import WebSocket from "ws";

const DEFAULT_RECONNECT_BASE_MS = 2_000;
const DEFAULT_RECONNECT_MAX_MS = 30_000;
const DEFAULT_KEEPALIVE_MS = 25_000;

export interface RealtimeDeviceState {
  id: string;
  state: unknown;
  capabilities: unknown;
}

export interface QuasarWsOptions {
  headers?: Record<string, string>;
  rejectUnauthorized?: boolean;
}

export interface QuasarWebSocketLike {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  send?(data: string): void;
  close(): void;
  ping?(): void;
}

export type QuasarWsFactory = (
  url: string,
  options: QuasarWsOptions,
) => QuasarWebSocketLike;

export const defaultQuasarWsFactory: QuasarWsFactory = (url, options) =>
  new WebSocket(url, {
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.rejectUnauthorized === undefined
      ? {}
      : { rejectUnauthorized: options.rejectUnauthorized }),
  }) as unknown as QuasarWebSocketLike;

export interface QuasarRealtimeOptions {
  getUpdatesUrl: () => string | null | Promise<string | null>;
  getCookieHeader: () => string | Promise<string>;
  onDeviceStates: (devices: RealtimeDeviceState[]) => void;
  onStatusChange?: (connected: boolean) => void;
  wsFactory?: QuasarWsFactory;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  keepaliveMs?: number;
}

export class QuasarRealtimeClient {
  private readonly getUpdatesUrl: QuasarRealtimeOptions["getUpdatesUrl"];
  private readonly getCookieHeader: QuasarRealtimeOptions["getCookieHeader"];
  private readonly onDeviceStates: QuasarRealtimeOptions["onDeviceStates"];
  private readonly onStatusChange: QuasarRealtimeOptions["onStatusChange"];
  private readonly wsFactory: QuasarWsFactory;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly keepaliveMs: number;

  private running = false;
  private connected = false;
  private attempt = 0;
  private generation = 0;
  private socket: QuasarWebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: QuasarRealtimeOptions) {
    this.getUpdatesUrl = options.getUpdatesUrl;
    this.getCookieHeader = options.getCookieHeader;
    this.onDeviceStates = options.onDeviceStates;
    this.onStatusChange = options.onStatusChange;
    this.wsFactory = options.wsFactory ?? defaultQuasarWsFactory;
    this.reconnectBaseMs = options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS;
    this.reconnectMaxMs = options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS;
    this.keepaliveMs = options.keepaliveMs ?? DEFAULT_KEEPALIVE_MS;
  }

  isConnected(): boolean {
    return this.connected;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    void this.connect();
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    this.attempt = 0;
    this.clearReconnect();
    this.stopKeepalive();
    const socket = this.socket;
    this.socket = null;
    this.setConnected(false);
    if (socket !== null) {
      try {
        socket.close();
      } catch {
        // сокет уже закрыт
      }
    }
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    const generation = ++this.generation;
    try {
      const url = await this.getUpdatesUrl();
      if (!this.running || generation !== this.generation) return;
      if (url === null || url === "") {
        this.scheduleReconnect();
        return;
      }
      const cookie = await this.getCookieHeader();
      if (!this.running || generation !== this.generation) return;

      const socket = this.wsFactory(url, { headers: { Cookie: cookie } });
      this.socket = socket;

      socket.on("open", () => {
        if (!this.running || generation !== this.generation) return;
        this.attempt = 0;
        this.setConnected(true);
        this.startKeepalive(socket);
      });
      socket.on("message", (data) => {
        if (!this.running || generation !== this.generation) return;
        this.handleMessage(data);
      });
      socket.on("error", () => {
        // ошибка всегда сопровождается close
      });
      socket.on("close", () => {
        if (generation !== this.generation) return;
        this.socket = null;
        this.stopKeepalive();
        this.setConnected(false);
        this.scheduleReconnect();
      });
    } catch {
      if (!this.running || generation !== this.generation) return;
      this.setConnected(false);
      this.scheduleReconnect();
    }
  }

  private handleMessage(data: unknown): void {
    const text = messageToText(data);
    if (text === null) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const record = asRecord(parsed);
    if (record === null || record.operation !== "update_states") return;
    let inner: unknown = record.message;
    if (typeof inner === "string") {
      try {
        inner = JSON.parse(inner);
      } catch {
        return;
      }
    }
    const devices: RealtimeDeviceState[] = [];
    for (const entry of asArray(asRecord(inner)?.updated_devices)) {
      const device = asRecord(entry);
      const id = asString(device?.id);
      if (device === null || id === null) continue;
      devices.push({
        id,
        state: device.state ?? null,
        capabilities: device.capabilities ?? [],
      });
    }
    if (devices.length > 0) this.onDeviceStates(devices);
  }

  private startKeepalive(socket: QuasarWebSocketLike): void {
    this.stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      try {
        socket.ping?.();
      } catch {
        // пинг не критичен
      }
    }, this.keepaliveMs);
    this.keepaliveTimer.unref?.();
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer !== null) return;
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** Math.min(this.attempt, 10),
    );
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setConnected(connected: boolean): void {
    if (this.connected === connected) return;
    this.connected = connected;
    this.onStatusChange?.(connected);
  }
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

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
