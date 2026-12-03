import { QuasarHttpError, type QuasarSession } from "./session";

const DEVICES_URL = "https://iot.quasar.yandex.ru/m/v3/user/devices";
const SCENARIOS_URL = "https://iot.quasar.yandex.ru/m/user/scenarios";
const SCENARIOS_V4_URL = "https://iot.quasar.yandex.ru/m/v4/user/scenarios";
const MAX_TTS_LENGTH = 300;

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
  householdId: string | null;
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
}

export class QuasarCloudClient {
  private readonly session: QuasarSession;
  private readonly scenarioIds = new Map<string, string>();

  constructor(options: QuasarCloudClientOptions) {
    this.session = options.session;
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
    const devices = asArray(data.devices);
    const speakers: QuasarSpeakerInfo[] = [];
    const onlineByDeviceId = new Map<string, boolean>();

    for (const entry of devices) {
      const device = asRecord(entry);
      if (device === null) continue;
      const quasarInfo = asRecord(device.quasar_info);
      const quasarId = asString(quasarInfo?.device_id);
      const platform = asString(quasarInfo?.platform);
      if (quasarId === null || platform === null) continue;
      const id = asString(device.id) ?? quasarId;
      const online = isOnline(device.state);
      onlineByDeviceId.set(id, online);
      speakers.push({
        id,
        quasarId,
        platform,
        name: asString(device.name) ?? id,
        roomId: referenceId(device.room),
        householdId:
          referenceId(device.household) ??
          asString(device.household_id) ??
          asString(device.householdId),
        online,
      });
    }

    return {
      speakers,
      updatesUrl: asString(data.updates_url) ?? asString(data.updatesUrl) ?? null,
      onlineByDeviceId,
    };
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
      const value = asString(asRecord(triggers[0])?.value);
      const id = asString(scenario.id);
      if (value === trigger && id !== null) {
        saveMap(deviceId, id);
        return id;
      }
    }

    const created = await this.session.requestJson(
      "POST",
      SCENARIOS_V4_URL,
      buildScenario(deviceId, []),
      signal,
    );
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
      await this.session.requestJson(
        "PUT",
        `${SCENARIOS_V4_URL}/${encodeURIComponent(scenarioId)}`,
        buildScenario(deviceId, [item]),
        signal,
      );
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

    await this.session.requestJson(
      "POST",
      `${SCENARIOS_URL}/${encodeURIComponent(scenarioId)}/actions`,
      undefined,
      signal,
    );
  }
}

function buildScenario(
  deviceId: string,
  items: Record<string, unknown>[],
): Record<string, unknown> {
  return {
    name: `BB ${deviceId.slice(0, 8)}`,
    icon: "home",
    triggers: [
      {
        type: "scenario.trigger.voice",
        value: encodeSpeakerTrigger(deviceId),
      },
    ],
    steps:
      items.length === 0
        ? []
        : [
            {
              type: "scenarios.steps.actions",
              parameters: { items },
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
