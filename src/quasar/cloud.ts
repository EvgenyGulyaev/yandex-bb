import { estimateSpeechDurationMs } from "./speech-format";
import { QuasarHttpError, type QuasarSession } from "./session";

const DEVICES_URL = "https://iot.quasar.yandex.ru/m/v3/user/devices";
const DEVICE_CONFIG_URL = "https://iot.quasar.yandex.ru/m/user/devices";
const SCENARIOS_URL = "https://iot.quasar.yandex.ru/m/user/scenarios";
const SCENARIOS_V4_URL = "https://iot.quasar.yandex.ru/m/v4/user/scenarios";
const SPEAKERS_ONLINE_STATS_URL = "https://quasar.yandex.ru/devices_online_stats";
const MAX_TTS_LENGTH = 100;
const SMART_SPEAKER_TYPE_PREFIX = "devices.types.smart_speaker";
const TTS_PLACEHOLDER_CAPABILITY: Record<string, unknown> = {
  type: "devices.capabilities.quasar",
  state: { instance: "tts", value: { text: "пустышка" } },
};

const TRIGGER_SOURCE = "0123456789abcdef-";
const TRIGGER_TARGET = "оеаинтсрвлкмдпуяы";

export function encodeSpeakerTrigger(uid: string): string {
  let result = "";
  for (const char of uid.toLowerCase()) {
    const index = TRIGGER_SOURCE.indexOf(char);
    result += index === -1 ? char : (TRIGGER_TARGET[index] ?? char);
  }
  return result;
}

export interface QuasarSpeakerInfo {
  id: string;
  quasarId: string;
  platform: string;
  name: string;
  roomId: string | null;
  roomName: string | null;
  householdId: string | null;
  householdName: string | null;
  online: boolean;
}

export interface QuasarDevicesResult {
  speakers: QuasarSpeakerInfo[];
  updatesUrl: string | null;
  onlineByDeviceId: Map<string, boolean>;
}

export type PlayerAction = "play" | "pause" | "next" | "prev" | "volume";

export interface QuasarCloudClientOptions {
  session: QuasarSession;
  delayImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export class QuasarCloudClient {
  private readonly session: QuasarSession;
  private readonly delayImpl: (
    ms: number,
    signal?: AbortSignal,
  ) => Promise<void>;
  private readonly scenarioIds = new Map<string, string>();

  constructor(options: QuasarCloudClientOptions) {
    this.session = options.session;
    this.delayImpl = options.delayImpl ?? abortableDelay;
  }

  async fetchDevicesAndUpdatesUrl(
    signal?: AbortSignal,
  ): Promise<QuasarDevicesResult> {
    const payload = await this.session.requestJson(
      "GET",
      DEVICES_URL,
      undefined,
      signal,
    );
    const record = asRecord(payload) ?? {};
    const data = asRecord(record.data) ?? record;
    const speakers: QuasarSpeakerInfo[] = [];
    const onlineByDeviceId = new Map<string, boolean>();
    const seenDeviceIds = new Set<string>();
    const roomNameById = new Map<string, string>();
    const householdNameById = new Map<string, string>();

    const addDevice = async (
      entry: unknown,
      fallbackHouseholdId: string | null,
      roomByDeviceId: Map<string, string>,
      fromHousehold: boolean,
    ): Promise<void> => {
      const device = asRecord(entry);
      if (device === null) return;
      const rawId = asString(device.id);
      if (rawId !== null) {
        if (seenDeviceIds.has(rawId)) return;
        seenDeviceIds.add(rawId);
      }
      const state = device.state;
      const online = isOnline(state);
      const explicit = asString(state)?.trim().toLowerCase();
      if (
        fromHousehold &&
        rawId !== null &&
        (explicit === "online" || explicit === "offline")
      ) {
        onlineByDeviceId.set(rawId, explicit === "online");
      }

      const info = await this.resolveQuasarInfo(device, rawId, signal);
      if (info === null) return;
      const id = rawId ?? info.quasarId;
      if (!fromHousehold) onlineByDeviceId.set(id, online);
      const roomId =
        referenceId(device.room) ??
        asString(device.room_id) ??
        roomByDeviceId.get(id) ??
        null;
      const householdId =
        referenceId(device.household) ??
        asString(device.household_id) ??
        asString(device.householdId) ??
        fallbackHouseholdId;
      speakers.push({
        id,
        quasarId: info.quasarId,
        platform: info.platform,
        name: asString(device.name) ?? id,
        roomId,
        roomName:
          roomId === null
            ? null
            : (roomNameById.get(roomId) ?? asString(device.room_name) ?? null),
        householdId,
        householdName:
          householdId === null
            ? null
            : (householdNameById.get(householdId) ?? null),
        online,
      });
    };

    for (const houseEntry of asArray(data.households)) {
      const house = asRecord(houseEntry);
      if (house === null) continue;
      const houseId = asString(house.id);
      const houseName = asString(house.name);
      if (houseId !== null && houseName !== null) {
        householdNameById.set(houseId, houseName);
      }
      const roomByDeviceId = new Map<string, string>();
      for (const roomEntry of asArray(house.rooms)) {
        const room = asRecord(roomEntry);
        if (room === null) continue;
        const roomId = asString(room.id);
        if (roomId === null) continue;
        const roomName = asString(room.name);
        if (roomName !== null) roomNameById.set(roomId, roomName);
        for (const roomDevice of [
          ...asArray(room.items),
          ...asArray(room.devices),
        ]) {
          const deviceId =
            asString(asRecord(roomDevice)?.id) ?? asString(roomDevice);
          if (deviceId !== null) roomByDeviceId.set(deviceId, roomId);
        }
      }
      const houseDevices = [
        ...asArray(house.all),
        ...asArray(house.unconfigured_devices),
      ];
      for (const entry of houseDevices) {
        await addDevice(entry, houseId, roomByDeviceId, true);
      }
    }

    for (const entry of asArray(data.devices)) {
      await addDevice(entry, null, new Map(), false);
    }

    if (speakers.length > 0) {
      const onlineStats = await this.fetchSpeakersOnlineStats(signal);
      if (onlineStats.size > 0) {
        for (const speaker of speakers) {
          const exact = onlineStats.get(speaker.quasarId);
          if (exact !== undefined) speaker.online = exact;
        }
      }
    }

    return {
      speakers,
      updatesUrl: asString(data.updates_url) ?? asString(data.updatesUrl) ?? null,
      onlineByDeviceId,
    };
  }

  async fetchSpeakersOnlineStats(
    signal?: AbortSignal,
  ): Promise<Map<string, boolean>> {
    const onlineById = new Map<string, boolean>();
    try {
      const payload = await this.session.requestJson(
        "GET",
        SPEAKERS_ONLINE_STATS_URL,
        undefined,
        signal,
      );
      const record = asRecord(payload);
      for (const entry of asArray(record?.items)) {
        const item = asRecord(entry);
        if (item === null) continue;
        const id = asString(item.id);
        const online = item.online;
        if (id !== null && typeof online === "boolean") {
          onlineById.set(id, online);
        }
      }
    } catch {
      return onlineById;
    }
    return onlineById;
  }

  private async resolveQuasarInfo(
    device: Record<string, unknown>,
    id: string | null,
    signal?: AbortSignal,
  ): Promise<{ quasarId: string; platform: string } | null> {
    const quasarInfo = asRecord(device.quasar_info);
    const quasarId = asString(quasarInfo?.device_id);
    const platform = asString(quasarInfo?.platform);
    if (quasarId !== null && platform !== null) return { quasarId, platform };

    const type = asString(device.type);
    if (
      id === null ||
      type === null ||
      !type.startsWith(SMART_SPEAKER_TYPE_PREFIX)
    ) {
      return null;
    }

    try {
      const payload = await this.session.requestJson(
        "GET",
        `${DEVICE_CONFIG_URL}/${encodeURIComponent(id)}/configuration`,
        undefined,
        signal,
      );
      const record = asRecord(payload);
      const data = asRecord(record?.data) ?? record;
      const configInfo = asRecord(data?.quasar_info);
      const configQuasarId = asString(configInfo?.device_id);
      const configPlatform = asString(configInfo?.platform);
      if (configQuasarId === null || configPlatform === null) return null;
      return { quasarId: configQuasarId, platform: configPlatform };
    } catch {
      return null;
    }
  }

  async ensureSpeakerScenario(
    deviceId: string,
    existingMap: Map<string, string>,
    saveMap: (deviceId: string, scenarioId: string) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = existingMap.get(deviceId);
    if (cached !== undefined) return cached;

    const trigger = encodeSpeakerTrigger(deviceId);
    const scenarios = await this.listScenarios(signal);
    for (const scenario of scenarios) {
      const triggers = asArray(scenario.triggers);
      const firstTrigger = asRecord(triggers[0]);
      const value =
        asString(firstTrigger?.value) ??
        asString(asRecord(firstTrigger?.trigger)?.value);
      const id = asString(scenario.id);
      if (value === trigger && id !== null) {
        saveMap(deviceId, id);
        return id;
      }
    }

    const created = await this.session.requestJson(
      "POST",
      SCENARIOS_V4_URL,
      buildScenario(deviceId, TTS_PLACEHOLDER_CAPABILITY),
      signal,
    );
    this.assertQuasarOk(created, "Не удалось создать сценарий для Станции.");
    const scenarioId = scenarioIdOf(created);
    if (scenarioId === null) {
      throw new Error("Не удалось создать сценарий для Станции.");
    }
    saveMap(deviceId, scenarioId);
    return scenarioId;
  }

  async say(deviceId: string, text: string, signal?: AbortSignal): Promise<void> {
    const trimmed = text.trim().slice(0, MAX_TTS_LENGTH);
    if (trimmed === "") throw new Error("Текст для озвучивания пуст.");
    await this.runScenarioAction(
      deviceId,
      {
        type: "devices.capabilities.quasar",
        state: { instance: "tts", value: { text: trimmed } },
      },
      signal,
    );
  }

  async sayChunks(
    deviceId: string,
    chunks: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> {
    const prepared = chunks
      .map((chunk) => chunk.trim().slice(0, MAX_TTS_LENGTH))
      .filter((chunk) => chunk !== "");
    if (prepared.length === 0) throw new Error("Текст для озвучивания пуст.");
    for (let index = 0; index < prepared.length; index += 1) {
      if (signal?.aborted === true) return;
      await this.say(deviceId, prepared[index] ?? "", signal);
      if (index < prepared.length - 1) {
        await this.delayImpl(
          estimateSpeechDurationMs(prepared[index] ?? ""),
          signal,
        );
      }
    }
  }

  async sendTextCommand(
    deviceId: string,
    phrase: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const trimmed = phrase.trim().slice(0, MAX_TTS_LENGTH);
    if (trimmed === "") throw new Error("Текст команды пуст.");
    await this.runScenarioAction(
      deviceId,
      {
        type: "devices.capabilities.quasar.server_action",
        state: { instance: "text_action", value: trimmed },
      },
      signal,
    );
  }

  async cloudPlayerAction(
    deviceId: string,
    action: PlayerAction,
    volume?: number,
    signal?: AbortSignal,
  ): Promise<void> {
    switch (action) {
      case "play":
        return this.sendTextCommand(deviceId, "продолжи", signal);
      case "pause":
        return this.sendTextCommand(deviceId, "пауза", signal);
      case "next":
        return this.sendTextCommand(deviceId, "следующий трек", signal);
      case "prev":
        return this.sendTextCommand(deviceId, "предыдущий трек", signal);
      case "volume":
        return this.sendTextCommand(
          deviceId,
          `громкость ${Math.round((volume ?? 0) * 10)}`,
          signal,
        );
    }
  }

  private async listScenarios(
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>[]> {
    const payload = await this.session.requestJson(
      "GET",
      SCENARIOS_URL,
      undefined,
      signal,
    );
    const record = asRecord(payload) ?? {};
    const data = asRecord(record.data) ?? record;
    const scenarios: Record<string, unknown>[] = [];
    for (const entry of asArray(data.scenarios)) {
      const scenario = asRecord(entry);
      if (scenario !== null) scenarios.push(scenario);
    }
    return scenarios;
  }

  private async runScenarioAction(
    deviceId: string,
    item: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<void> {
    let scenarioId = await this.ensureSpeakerScenario(
      deviceId,
      this.scenarioIds,
      (id, value) => this.scenarioIds.set(id, value),
      signal,
    );

    const update = async (): Promise<void> => {
      const updated = await this.session.requestJson(
        "PUT",
        `${SCENARIOS_V4_URL}/${encodeURIComponent(scenarioId)}`,
        buildScenario(deviceId, item),
        signal,
      );
      this.assertQuasarOk(updated, "Не удалось обновить сценарий Станции.");
    };

    try {
      await update();
    } catch (cause) {
      if (cause instanceof QuasarHttpError && cause.status === 404) {
        this.scenarioIds.delete(deviceId);
        scenarioId = await this.ensureSpeakerScenario(
          deviceId,
          this.scenarioIds,
          (id, value) => this.scenarioIds.set(id, value),
          signal,
        );
        await update();
      } else {
        throw cause;
      }
    }

    const action = await this.session.requestJson(
      "POST",
      `${SCENARIOS_URL}/${encodeURIComponent(scenarioId)}/actions`,
      undefined,
      signal,
    );
    this.assertQuasarOk(action, "Не удалось запустить сценарий Станции.");
  }

  private assertQuasarOk(payload: unknown, fallbackMessage: string): void {
    const record = asRecord(payload);
    if (record === null) return;
    const status = asString(record.status);
    if (status === null) return;
    const normalized = status.trim().toLowerCase();
    if (normalized === "ok" || normalized === "success") return;
    const reason =
      asString(record.message) ?? asString(record.code) ?? fallbackMessage;
    throw new Error(this.session.sanitize(reason));
  }
}

function buildScenario(
  deviceId: string,
  capability: Record<string, unknown>,
): Record<string, unknown> {
  return {
    name: `BB ${deviceId.slice(0, 8)}`,
    icon: "home",
    triggers: [
      {
        trigger: {
          type: "scenario.trigger.voice",
          value: encodeSpeakerTrigger(deviceId),
        },
      },
    ],
    steps: [
      {
        type: "scenarios.steps.actions.v2",
        parameters: {
          items: [
            {
              id: deviceId,
              type: "step.action.item.device",
              value: {
                id: deviceId,
                item_type: "device",
                capabilities: [capability],
              },
            },
          ],
        },
      },
    ],
  };
}

function scenarioIdOf(payload: unknown): string | null {
  const record = asRecord(payload);
  if (record === null) return null;
  const data = asRecord(record.data);
  return (
    asString(record.scenario_id) ??
    asString(record.id) ??
    asString(data?.scenario_id) ??
    asString(data?.id) ??
    null
  );
}

function isOnline(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "boolean") return value;
  const state = asString(value)?.trim().toLowerCase();
  return state === "online" || state === "ok";
}

function referenceId(value: unknown): string | null {
  if (typeof value === "string") return value;
  return asString(asRecord(value)?.id);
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

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, Math.max(0, ms));
    signal?.addEventListener("abort", finish, { once: true });
  });
}
