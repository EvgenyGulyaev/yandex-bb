import { randomUUID } from "node:crypto";
import {
  defaultQuasarWsFactory,
  type QuasarWebSocketLike,
  type QuasarWsFactory,
} from "./realtime";
import { discoverYandexStations, type DiscoveredStation } from "./mdns";
import type { StationPlayerState } from "../shared/schema";
import type { QuasarSession } from "./session";

const DISCOVERY_CACHE_MS = 5 * 60_000;
const DEFAULT_THROTTLE_MS = 500;
const COMMAND_TIMEOUT_MS = 5_000;
const DISCOVERY_TIMEOUT_MS = 2_500;

export interface GlagolSpeaker {
  quasarId: string;
  platform: string;
}

export interface StationUpdate {
  quasarId: string;
  player: StationPlayerState;
}

export interface GlagolCommandPayload {
  command: string;
  volume?: number;
  text?: string;
}

export interface GlagolManagerOptions {
  session: QuasarSession;
  discoverImpl?: (
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => Promise<DiscoveredStation[]>;
  wsFactory?: QuasarWsFactory;
  onStationUpdate: (update: StationUpdate) => void;
  throttleMs?: number;
  now?: () => number;
  commandTimeoutMs?: number;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface StationConnection {
  quasarId: string;
  platform: string;
  host: string;
  port: number;
  socket: QuasarWebSocketLike | null;
  token: string | null;
  connected: boolean;
  lastEmitted: StationPlayerState | null;
  pending: StationPlayerState | null;
  emitTimer: ReturnType<typeof setTimeout> | null;
  lastEmitAt: number;
  requests: Map<string, PendingRequest>;
}

export function emptyPlayerState(): StationPlayerState {
  return {
    playing: false,
    volume: null,
    aliceState: null,
    title: null,
    subtitle: null,
    hasNext: false,
    hasPrev: false,
  };
}

export class GlagolManager {
  private readonly session: QuasarSession;
  private readonly discoverImpl: NonNullable<GlagolManagerOptions["discoverImpl"]>;
  private readonly wsFactory: QuasarWsFactory;
  private readonly onStationUpdate: GlagolManagerOptions["onStationUpdate"];
  private readonly throttleMs: number;
  private readonly now: () => number;
  private readonly commandTimeoutMs: number;

  private running = false;
  private speakers: GlagolSpeaker[] = [];
  private cachedStations: DiscoveredStation[] | null = null;
  private discoveredAt = 0;
  private syncing: Promise<void> | null = null;
  private readonly connections = new Map<string, StationConnection>();

  constructor(options: GlagolManagerOptions) {
    this.session = options.session;
    this.discoverImpl = options.discoverImpl ?? discoverYandexStations;
    this.wsFactory = options.wsFactory ?? defaultQuasarWsFactory;
    this.onStationUpdate = options.onStationUpdate;
    this.throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS;
    this.now = options.now ?? Date.now;
    this.commandTimeoutMs = options.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
  }

  get connectedCount(): number {
    let count = 0;
    for (const connection of this.connections.values()) {
      if (connection.connected && connection.socket !== null) count += 1;
    }
    return count;
  }

  isConnected(quasarId: string): boolean {
    const connection = this.connections.get(quasarId);
    return (
      connection !== undefined &&
      connection.connected &&
      connection.socket !== null
    );
  }

  getPlayerState(quasarId: string): StationPlayerState | null {
    return this.connections.get(quasarId)?.lastEmitted ?? null;
  }

  async sync(speakers: GlagolSpeaker[]): Promise<void> {
    this.speakers = speakers;
    this.running = true;
    if (this.syncing !== null) return this.syncing;
    this.syncing = this.runSync().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  async sendCommand(
    quasarId: string,
    payload: GlagolCommandPayload,
  ): Promise<unknown> {
    const connection = this.connections.get(quasarId);
    if (connection === undefined || !this.isConnected(quasarId)) {
      throw new Error("Станция не подключена локально.");
    }
    const requestId = this.sendPayload(connection, payload);
    if (requestId === null) {
      throw new Error("Не удалось отправить команду Станции.");
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        connection.requests.delete(requestId);
        reject(new Error("Станция не ответила на команду."));
      }, this.commandTimeoutMs);
      timer.unref?.();
      connection.requests.set(requestId, { resolve, reject, timer });
    });
  }

  stop(): void {
    this.running = false;
    this.speakers = [];
    for (const quasarId of [...this.connections.keys()]) {
      this.closeConnection(quasarId);
    }
    this.connections.clear();
    this.cachedStations = null;
    this.discoveredAt = 0;
  }

  private async runSync(): Promise<void> {
    const now = this.now();
    if (
      this.cachedStations === null ||
      now - this.discoveredAt > DISCOVERY_CACHE_MS
    ) {
      try {
        this.cachedStations = await this.discoverImpl({
          timeoutMs: DISCOVERY_TIMEOUT_MS,
        });
      } catch {
        this.cachedStations = [];
      }
      this.discoveredAt = now;
    }
    if (!this.running) return;
    this.reconcile();
  }

  private reconcile(): void {
    const stations = this.cachedStations ?? [];
    const byQuasarId = new Map<string, DiscoveredStation>();
    for (const station of stations) byQuasarId.set(station.deviceId, station);

    const wanted = new Map<string, DiscoveredStation>();
    const platforms = new Map<string, string>();
    for (const speaker of this.speakers) {
      const station = byQuasarId.get(speaker.quasarId);
      if (station === undefined) continue;
      wanted.set(speaker.quasarId, station);
      platforms.set(speaker.quasarId, speaker.platform);
    }

    for (const [quasarId, connection] of [...this.connections]) {
      const target = wanted.get(quasarId);
      if (
        target === undefined ||
        target.host !== connection.host ||
        target.port !== connection.port
      ) {
        this.closeConnection(quasarId);
      }
    }

    for (const [quasarId, station] of wanted) {
      if (this.connections.has(quasarId)) continue;
      const platform = platforms.get(quasarId) ?? station.platform;
      void this.connectStation(quasarId, station, platform);
    }
  }

  private async connectStation(
    quasarId: string,
    station: DiscoveredStation,
    platform: string,
  ): Promise<void> {
    const connection: StationConnection = {
      quasarId,
      platform,
      host: station.host,
      port: station.port,
      socket: null,
      token: null,
      connected: false,
      lastEmitted: null,
      pending: null,
      emitTimer: null,
      lastEmitAt: 0,
      requests: new Map(),
    };
    this.connections.set(quasarId, connection);

    try {
      const token = await this.session.getGlagolToken(quasarId, platform);
      if (!this.running || this.connections.get(quasarId) !== connection) return;
      connection.token = token;
      const socket = this.wsFactory(`wss://${station.host}:${station.port}`, {
        rejectUnauthorized: false,
      });
      connection.socket = socket;
      socket.on("open", () => {
        if (!this.running || this.connections.get(quasarId) !== connection) {
          return;
        }
        connection.connected = true;
        this.sendPayload(connection, { command: "softwareVersion" });
      });
      socket.on("message", (data) => {
        if (this.connections.get(quasarId) !== connection) return;
        this.handleMessage(connection, data);
      });
      socket.on("error", () => {
        // ошибка сопровождается close
      });
      socket.on("close", () => {
        if (this.connections.get(quasarId) !== connection) return;
        connection.connected = false;
        connection.socket = null;
        this.closeConnection(quasarId);
      });
    } catch {
      if (this.connections.get(quasarId) === connection) {
        this.closeConnection(quasarId);
      }
    }
  }

  private sendPayload(
    connection: StationConnection,
    payload: GlagolCommandPayload,
  ): string | null {
    if (connection.socket === null || connection.token === null) return null;
    const id = randomUUID();
    try {
      connection.socket.send?.(
        JSON.stringify({
          conversationToken: connection.token,
          id,
          payload,
          sentTime: this.now(),
        }),
      );
    } catch {
      return null;
    }
    return id;
  }

  private handleMessage(connection: StationConnection, data: unknown): void {
    const text = messageToText(data);
    if (text === null) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const record = asRecord(parsed);
    if (record === null) return;

    const requestId =
      asString(record.requestId) ?? asString(record.id);
    if (requestId !== null) {
      const pending = connection.requests.get(requestId);
      if (pending !== undefined) {
        clearTimeout(pending.timer);
        connection.requests.delete(requestId);
        pending.resolve(record);
      }
    }

    const state = asRecord(record.state) ?? asRecord(record.payload);
    if (state === null) return;
    const nested =
      asRecord(state.playerState) ??
      asRecord(state.player_state) ??
      asRecord(asRecord(state.state)?.playerState) ??
      asRecord(asRecord(state.state)?.player_state);
    const playerState = nested === null ? state : { ...nested, ...state };
    this.applyPlayerState(connection, playerState);
  }

  private applyPlayerState(
    connection: StationConnection,
    playerState: Record<string, unknown>,
  ): void {
    const previous = connection.lastEmitted;
    const volume = normalizeVolume(asNumber(playerState.volume));
    const next: StationPlayerState = {
      playing: asBoolean(playerState.playing) ?? previous?.playing ?? false,
      volume: volume ?? previous?.volume ?? null,
      aliceState:
        asString(playerState.aliceState) ??
        asString(playerState.alice_state) ??
        previous?.aliceState ??
        null,
      title: asString(playerState.title) ?? previous?.title ?? null,
      subtitle: asString(playerState.subtitle) ?? previous?.subtitle ?? null,
      hasNext:
        asBoolean(playerState.hasNext) ??
        asBoolean(playerState.has_next) ??
        previous?.hasNext ??
        false,
      hasPrev:
        asBoolean(playerState.hasPrev) ??
        asBoolean(playerState.has_prev) ??
        previous?.hasPrev ??
        false,
    };

    if (previous !== null && samePlayerState(previous, next)) return;

    const now = this.now();
    const elapsed = now - connection.lastEmitAt;
    if (connection.lastEmitAt === 0 || elapsed >= this.throttleMs) {
      this.emit(connection, next, now);
      return;
    }

    connection.pending = next;
    if (connection.emitTimer === null) {
      connection.emitTimer = setTimeout(() => {
        connection.emitTimer = null;
        const pending = connection.pending;
        connection.pending = null;
        if (pending !== null) this.emit(connection, pending, this.now());
      }, this.throttleMs - elapsed);
      connection.emitTimer.unref?.();
    }
  }

  private emit(
    connection: StationConnection,
    player: StationPlayerState,
    now: number,
  ): void {
    connection.lastEmitted = player;
    connection.lastEmitAt = now;
    this.onStationUpdate({ quasarId: connection.quasarId, player });
  }

  private closeConnection(quasarId: string): void {
    const connection = this.connections.get(quasarId);
    if (connection === undefined) return;
    this.connections.delete(quasarId);
    if (connection.emitTimer !== null) {
      clearTimeout(connection.emitTimer);
      connection.emitTimer = null;
    }
    for (const pending of connection.requests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Соединение со Станцией закрыто."));
    }
    connection.requests.clear();
    const socket = connection.socket;
    connection.socket = null;
    connection.connected = false;
    if (socket !== null) {
      try {
        socket.close();
      } catch {
        // сокет уже закрыт
      }
    }
  }
}

function samePlayerState(
  left: StationPlayerState,
  right: StationPlayerState,
): boolean {
  return (
    left.playing === right.playing &&
    left.volume === right.volume &&
    left.aliceState === right.aliceState &&
    left.title === right.title &&
    left.subtitle === right.subtitle &&
    left.hasNext === right.hasNext &&
    left.hasPrev === right.hasPrev
  );
}

function normalizeVolume(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const normalized = value > 1 && value <= 10 ? value / 10 : value;
  return Math.min(1, Math.max(0, normalized));
}

function messageToText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    );
  }
  if (typeof data === "object" && data !== null) return String(data);
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}
