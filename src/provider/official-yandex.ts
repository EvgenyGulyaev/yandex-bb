import type {
  ConnectionState,
  DeviceCategory,
  Household,
  ProviderFeatures,
  Room,
  SmartHomeAction,
  SmartHomeCapability,
  SmartHomeDevice,
  SmartHomeGroup,
  SmartHomeProperty,
  SmartHomeScenario,
  SmartHomeSnapshot,
} from "../shared/schema";
import type {
  ActionExecutionResult,
  BatchActionResult,
  ConnectionTestResult,
  DeviceDetails,
  SmartHomeProvider,
} from "./types";

const DEFAULT_BASE_URL = "https://api.iot.yandex.net";
const DEFAULT_TIMEOUT_MS = 10_000;

export class RateLimitError extends Error {
  readonly isRateLimit = true;

  constructor(message: string) {
    super(message);
    this.name = "RateLimitError";
  }
}

class HttpStatusError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

const FEATURES: ProviderFeatures = {
  realtimePush: false,
  stationTts: false,
  stationCommands: false,
  scenarios: true,
  groups: true,
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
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

export function connectionStateOf(value: unknown): ConnectionState {
  const state = asString(value)?.trim().toLowerCase();
  if (state === "online") return "online";
  if (
    state === "offline" ||
    state === "not_found" ||
    state === "unreachable" ||
    state === "error"
  ) {
    return "offline";
  }
  return "unknown";
}

function categoryOfType(type: string | null): DeviceCategory {
  if (type === null) return "other";
  if (type.startsWith("devices.types.light")) return "light";
  if (type.startsWith("devices.types.socket")) return "socket";
  if (type.startsWith("devices.types.switch")) return "switch";
  return "other";
}

function boundedMessage(message: string, max = 200): string {
  return message.length <= max ? message : `${message.slice(0, max - 1)}…`;
}

export interface OfficialYandexProviderOptions {
  token: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class OfficialYandexProvider implements SmartHomeProvider {
  readonly id = "yandex-official";
  readonly features = FEATURES;

  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OfficialYandexProviderOptions) {
    this.token = options.token;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async getSnapshot(signal?: AbortSignal): Promise<SmartHomeSnapshot> {
    const payload = await this.requestJson("/v1.0/user/info", { method: "GET" }, signal);
    return normalizeUserInfo(payload, (message) => this.sanitize(message));
  }

  async executeDeviceAction(
    deviceId: string,
    actions: SmartHomeAction[],
    signal?: AbortSignal,
  ): Promise<ActionExecutionResult> {
    const payload = await this.requestJson(
      "/v1.0/devices/actions",
      {
        method: "POST",
        body: JSON.stringify({
          devices: [{ id: deviceId, actions: actions.map(serializeAction) }],
        }),
      },
      signal,
    );
    return inspectActionResult(payload, (message) => this.sanitize(message));
  }

  async executeGroupAction(
    groupId: string,
    actions: SmartHomeAction[],
    signal?: AbortSignal,
  ): Promise<ActionExecutionResult> {
    const payload = await this.requestJson(
      `/v1.0/groups/${encodeURIComponent(groupId)}/actions`,
      {
        method: "POST",
        body: JSON.stringify({ actions: actions.map(serializeAction) }),
      },
      signal,
    );
    return inspectActionResult(payload, (message) => this.sanitize(message));
  }

  async executeBatchDeviceAction(
    deviceIds: string[],
    actions: SmartHomeAction[],
    signal?: AbortSignal,
  ): Promise<BatchActionResult> {
    const serialized = actions.map(serializeAction);
    const payload = await this.requestJson(
      "/v1.0/devices/actions",
      {
        method: "POST",
        body: JSON.stringify({
          devices: deviceIds.map((id) => ({ id, actions: serialized })),
        }),
      },
      signal,
    );
    return inspectBatchActionResult(payload, (message) => this.sanitize(message));
  }

  async getDeviceState(
    deviceId: string,
    signal?: AbortSignal,
  ): Promise<ConnectionState> {
    const details = await this.getDeviceDetails(deviceId, signal);
    return details.connectionState;
  }

  async getDeviceDetails(
    deviceId: string,
    signal?: AbortSignal,
  ): Promise<DeviceDetails> {
    let payload: unknown;
    try {
      payload = await this.requestJson(
        `/v1.0/devices/${encodeURIComponent(deviceId)}`,
        { method: "GET" },
        signal,
      );
    } catch (cause) {
      if (cause instanceof HttpStatusError && cause.status === 404) {
        return { connectionState: "offline" };
      }
      throw cause;
    }
    const record = asRecord(payload);
    if (record === null) {
      throw new Error("Сервис Умного дома Яндекса вернул некорректный ответ.");
    }
    const body = asRecord(record.payload);
    const state = record.state ?? body?.state;
    const rawCapabilities = record.capabilities ?? body?.capabilities;
    const capabilityList = Array.isArray(rawCapabilities) ? rawCapabilities : null;
    const rawProperties = asArray(record.properties ?? body?.properties);
    const capabilities =
      capabilityList === null ? undefined : normalizeCapabilities(capabilityList);
    return {
      connectionState: connectionStateOf(state),
      ...(capabilities === undefined
        ? {}
        : {
            capabilities,
            lastUpdated:
              capabilityList === null
                ? null
                : lastUpdatedOf(capabilityList, rawProperties),
          }),
    };
  }

  async runScenario(
    scenarioId: string,
    signal?: AbortSignal,
  ): Promise<ActionExecutionResult> {
    const payload = await this.requestJson(
      `/v1.0/scenarios/${encodeURIComponent(scenarioId)}/actions`,
      { method: "POST" },
      signal,
    );
    const record = asRecord(payload);
    if (record !== null) {
      const status = asString(record.status) ?? asString(record.state);
      if (status === "ok" || status === "success") return { ok: true };
      if (status !== null) return { ok: false, error: "Сценарий не запустился." };
    }
    return { ok: true };
  }

  private sanitize(message: string): string {
    return sanitizeSecretText(message, this.token);
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionTestResult> {
    const snapshot = await this.getSnapshot(signal);
    return {
      ok: true,
      deviceCount: snapshot.devices.length,
      scenarioCount: snapshot.scenarios.length,
    };
  }

  private async requestJson(
    path: string,
    init: { method: string; body?: string },
    signal?: AbortSignal,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const forwardAbort = () => controller.abort();
    if (signal !== undefined) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", forwardAbort, { once: true });
    }
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json",
      };
      if (init.body !== undefined) headers["Content-Type"] = "application/json";

      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method: init.method,
          headers,
          body: init.body,
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) throw new Error(TIMEOUT_MESSAGE);
        throw new Error(NETWORK_MESSAGE);
      }

      if (!response.ok) {
        if (response.status === 429) {
          throw new RateLimitError(describeHttpStatus(429));
        }
        throw new HttpStatusError(response.status, describeHttpStatus(response.status));
      }

      try {
        return (await response.json()) as unknown;
      } catch {
        if (controller.signal.aborted) throw new Error(TIMEOUT_MESSAGE);
        throw new Error("Сервис Умного дома Яндекса вернул некорректный ответ.");
      }
    } finally {
      clearTimeout(timer);
      if (signal !== undefined) signal.removeEventListener("abort", forwardAbort);
    }
  }
}

const TIMEOUT_MESSAGE = "Таймаут запроса к api.iot.yandex.net.";
const NETWORK_MESSAGE = "Не удалось подключиться к api.iot.yandex.net.";

function describeHttpStatus(status: number): string {
  if (status === 401 || status === 403) {
    return "Недействительный OAuth-токен или отсутствуют права iot:view / iot:control";
  }
  if (status === 429) {
    return "Превышен лимит запросов к API Яндекса. Повторите через несколько секунд.";
  }
  if (status >= 500) {
    return "Сервис Умного дома Яндекса временно недоступен.";
  }
  return `API Умного дома Яндекса вернул ошибку ${status}.`;
}

export function serializeAction(action: SmartHomeAction): JsonRecord {
  switch (action.kind) {
    case "on_off":
      return {
        type: "devices.capabilities.on_off",
        state: { instance: "on", value: action.on },
      };
    case "brightness":
      return {
        type: "devices.capabilities.range",
        state: { instance: "brightness", value: action.value },
      };
    case "temperature_k":
      return {
        type: "devices.capabilities.color_setting",
        state: { instance: "temperature_k", value: action.value },
      };
    case "color_rgb":
      return {
        type: "devices.capabilities.color_setting",
        state: { instance: "rgb", value: action.value },
      };
    case "color_hsv":
      return {
        type: "devices.capabilities.color_setting",
        state: {
          instance: "hsv",
          value: { h: action.h, s: action.s, v: action.v },
        },
      };
    case "color_scene":
      return {
        type: "devices.capabilities.color_setting",
        state: { instance: "scene", value: action.scene },
      };
    case "range":
      return {
        type: "devices.capabilities.range",
        state: { instance: action.instance, value: action.value },
      };
    case "mode":
      return {
        type: "devices.capabilities.mode",
        state: { instance: action.instance, value: action.value },
      };
    case "toggle":
      return {
        type: "devices.capabilities.toggle",
        state: { instance: action.instance, value: action.value },
      };
  }
}

function sanitizeSecretText(message: string, token: string): string {
  let result = message.replace(/Bearer\s+[^\s"']+/giu, "Bearer ***");
  const trimmed = token.trim();
  if (trimmed !== "") result = result.split(trimmed).join("***");
  return result;
}

function inspectActionResult(
  payload: unknown,
  sanitize: (message: string) => string = (message) => message,
): ActionExecutionResult {
  const record = asRecord(payload);
  if (record === null) {
    return { ok: false, error: "Сервис Умного дома Яндекса вернул некорректный ответ." };
  }

  const topStatus = (asString(record.status) ?? asString(record.state) ?? "ok").toLowerCase();
  if (topStatus !== "ok" && topStatus !== "success") {
    const code = asString(record.error_code);
    const detail = asString(record.error_message);
    const suffix = detail ?? code;
    return {
      ok: false,
      error: boundedMessage(
        sanitize(
          suffix === null
            ? "API Умного дома Яндекса отклонил команду."
            : `API Умного дома Яндекса отклонил команду: ${suffix}`,
        ),
      ),
    };
  }

  for (const device of asArray(record.devices)) {
    const deviceRecord = asRecord(device);
    if (deviceRecord === null) continue;
    for (const capability of asArray(deviceRecord.capabilities)) {
      const capabilityRecord = asRecord(capability);
      if (capabilityRecord === null) continue;
      const state = asRecord(capabilityRecord.state);
      const result = asRecord(state?.action_result);
      if (result === null) continue;
      const actionStatus = (asString(result.status) ?? "").toUpperCase();
      if (actionStatus === "ERROR") {
        const code = asString(result.error_code);
        const detail = asString(result.error_message);
        const suffix = detail ?? code;
        return {
          ok: false,
          error: boundedMessage(
            sanitize(
              suffix === null
                ? "Устройство не выполнило команду."
                : `Устройство не выполнило команду: ${suffix}`,
            ),
          ),
        };
      }
    }
  }

  return { ok: true };
}

const OFFLINE_ERROR_CODES = new Set(["DEVICE_UNREACHABLE", "OFFLINE"]);

function inspectBatchActionResult(
  payload: unknown,
  sanitize: (message: string) => string = (message) => message,
): BatchActionResult {
  const record = asRecord(payload);
  if (record === null) {
    return {
      ok: false,
      error: "Сервис Умного дома Яндекса вернул некорректный ответ.",
    };
  }

  const topStatus = (asString(record.status) ?? asString(record.state) ?? "ok").toLowerCase();
  if (topStatus !== "ok" && topStatus !== "success") {
    const code = asString(record.error_code);
    const detail = asString(record.error_message);
    return {
      ok: false,
      error: boundedMessage(
        sanitize(
          detail ?? code ?? "API Умного дома Яндекса отклонил команду.",
        ),
      ),
      offlineDeviceIds: [],
    };
  }

  const offlineDeviceIds = new Set<string>();
  let firstError: string | null = null;

  for (const entry of asArray(record.devices)) {
    const device = asRecord(entry);
    if (device === null) continue;
    const deviceId = asString(device.id);
    const recordError = (code: string | null, detail: string | null): void => {
      if (firstError !== null) return;
      firstError = boundedMessage(
        sanitize(
          detail === null
            ? code === null
              ? "Устройство не выполнило команду."
              : `Устройство не выполнило команду: ${code}`
            : `Устройство не выполнило команду: ${detail}`,
        ),
      );
    };

    const deviceErrorCode = asString(device.error_code);
    if (deviceErrorCode !== null) {
      if (OFFLINE_ERROR_CODES.has(deviceErrorCode) && deviceId !== null) {
        offlineDeviceIds.add(deviceId);
      }
      recordError(deviceErrorCode, asString(device.error_message));
    }

    for (const capability of asArray(device.capabilities)) {
      const capabilityRecord = asRecord(capability);
      if (capabilityRecord === null) continue;
      const state = asRecord(capabilityRecord.state);
      const result = asRecord(state?.action_result);
      if (result === null) continue;
      const actionStatus = (asString(result.status) ?? "").toUpperCase();
      if (actionStatus !== "ERROR") continue;
      const code = asString(result.error_code);
      if (code !== null && OFFLINE_ERROR_CODES.has(code) && deviceId !== null) {
        offlineDeviceIds.add(deviceId);
      }
      recordError(code, asString(result.error_message));
    }
  }

  if (firstError !== null) {
    return { ok: false, error: firstError, offlineDeviceIds: [...offlineDeviceIds] };
  }
  return { ok: true, offlineDeviceIds: [...offlineDeviceIds] };
}

export function normalizeUserInfo(
  payload: unknown,
  sanitize: (message: string) => string = (message) => message,
): SmartHomeSnapshot {
  const record = asRecord(payload);
  if (record === null) {
    throw new Error("Сервис Умного дома Яндекса вернул некорректный ответ.");
  }
  const status = asString(record.status);
  if (status !== null && status !== "ok") {
    const code = asString(record.error_code);
    throw new Error(
      boundedMessage(
        sanitize(
          code === null
            ? "API Умного дома Яндекса вернул ошибку."
            : `API Умного дома Яндекса вернул ошибку ${boundedMessage(code, 60)}.`,
        ),
      ),
    );
  }

  const households: Household[] = [];
  for (const entry of asArray(record.households)) {
    const household = asRecord(entry);
    const id = asString(household?.id);
    if (id === null) continue;
    households.push({ id, name: asString(household?.name) ?? id });
  }

  const roomHousehold = new Map<string, string | null>();
  const roomDeviceIds = new Map<string, string>();
  const rooms: Room[] = [];
  for (const entry of asArray(record.rooms)) {
    const room = asRecord(entry);
    const id = asString(room?.id);
    if (id === null) continue;
    const householdId =
      asString(room?.household_id) ?? asString(room?.householdId) ?? null;
    roomHousehold.set(id, householdId);
    rooms.push({ id, name: asString(room?.name) ?? id, householdId });
    for (const deviceRef of asArray(room?.devices)) {
      const deviceId =
        typeof deviceRef === "string" ? deviceRef : asString(asRecord(deviceRef)?.id);
      if (deviceId !== null && !roomDeviceIds.has(deviceId)) {
        roomDeviceIds.set(deviceId, id);
      }
    }
  }

  const groups: SmartHomeGroup[] = [];
  const groupDeviceIds = new Map<string, string[]>();
  for (const entry of asArray(record.groups)) {
    const group = asRecord(entry);
    const id = asString(group?.id);
    if (id === null) continue;
    const type = asString(group?.type) ?? "";
    const deviceIds: string[] = [];
    for (const deviceRef of asArray(group?.devices)) {
      const deviceId =
        typeof deviceRef === "string" ? deviceRef : asString(asRecord(deviceRef)?.id);
      if (deviceId !== null) deviceIds.push(deviceId);
    }
    groupDeviceIds.set(id, deviceIds);
    groups.push({
      id,
      name: asString(group?.name) ?? id,
      type,
      category: categoryOfType(type),
      householdId: asString(group?.household_id) ?? null,
      deviceIds,
      capabilities: normalizeCapabilities(asArray(group?.capabilities)),
    });
  }

  const devices: SmartHomeDevice[] = [];
  for (const entry of asArray(record.devices)) {
    const device = asRecord(entry);
    if (device === null) continue;
    const id = asString(device.id);
    if (id === null) continue;
    const type = asString(device.type) ?? "";

    const roomId = resolveRoomId(device, roomDeviceIds);
    const householdId =
      asString(device?.household_id) ??
      (roomId === null ? null : roomHousehold.get(roomId) ?? null);

    const deviceGroupIds = new Set<string>();
    for (const groupRef of asArray(device?.groups)) {
      const groupId =
        typeof groupRef === "string" ? groupRef : asString(asRecord(groupRef)?.id);
      if (groupId !== null) deviceGroupIds.add(groupId);
    }
    for (const [groupId, ids] of groupDeviceIds) {
      if (ids.includes(id)) deviceGroupIds.add(groupId);
    }

    const capabilities = asArray(device?.capabilities);
    const properties = asArray(device?.properties);

    devices.push({
      id,
      name: asString(device?.name) ?? id,
      type,
      category: categoryOfType(type),
      roomId,
      householdId,
      groupIds: [...deviceGroupIds],
      capabilities: normalizeCapabilities(capabilities),
      properties: normalizeProperties(properties),
      lastUpdated: lastUpdatedOf(capabilities, properties),
      connectionState: connectionStateOf(device.state),
    });
  }

  const scenarios: SmartHomeScenario[] = [];
  for (const entry of asArray(record.scenarios)) {
    const scenario = asRecord(entry);
    const id = asString(scenario?.id);
    if (id === null) continue;
    scenarios.push({
      id,
      name: asString(scenario?.name) ?? id,
      isActive: asBoolean(scenario?.is_active) ?? asBoolean(scenario?.isActive) ?? false,
      icon: asString(scenario?.icon),
    });
  }

  return {
    providerId: "yandex-official",
    features: FEATURES,
    fetchedAt: Date.now(),
    households,
    rooms,
    groups,
    devices,
    scenarios,
  };
}

function resolveRoomId(
  device: JsonRecord,
  roomDeviceIds: Map<string, string>,
): string | null {
  const direct =
    asString(device.room) ??
    asString(device.room_id) ??
    asString(asRecord(device.room)?.id);
  if (direct !== null) return direct;
  const id = asString(device.id);
  if (id === null) return null;
  return roomDeviceIds.get(id) ?? null;
}

function lastUpdatedOf(
  capabilities: unknown[],
  properties: unknown[],
): number | null {
  let latest: number | null = null;
  for (const list of [capabilities, properties]) {
    for (const entry of list) {
      const record = asRecord(entry);
      if (record === null) continue;
      const state = asRecord(record.state);
      for (const candidate of [record.last_updated, state?.last_updated]) {
        const value = asNumber(candidate);
        if (value !== null && (latest === null || value > latest)) latest = value;
      }
    }
  }
  return latest;
}

function normalizeCapabilities(entries: unknown[]): SmartHomeCapability[] {
  const capabilities: SmartHomeCapability[] = [];
  for (const entry of entries) {
    const capability = asRecord(entry);
    if (capability === null) continue;
    const type = asString(capability.type) ?? "";
    const retrievable = asBoolean(capability.retrievable) ?? false;
    const parameters = asRecord(capability.parameters);
    const state = asRecord(capability.state);

    if (type === "devices.capabilities.on_off") {
      capabilities.push({
        kind: "on_off",
        retrievable,
        split: asBoolean(parameters?.split) ?? false,
        on: asBoolean(state?.value),
      });
      continue;
    }

    if (type === "devices.capabilities.range") {
      const instance = asString(parameters?.instance) ?? asString(state?.instance);
      const range = asRecord(parameters?.range);
      const min = asNumber(range?.min) ?? asNumber(parameters?.min);
      const max = asNumber(range?.max) ?? asNumber(parameters?.max);
      const precision =
        asNumber(range?.precision) ?? asNumber(parameters?.precision);
      if (instance === "brightness") {
        capabilities.push({
          kind: "brightness",
          retrievable,
          value: asNumber(state?.value),
          min: min ?? 1,
          max: max ?? 100,
          precision: precision ?? 1,
        });
        continue;
      }
      capabilities.push({
        kind: "range",
        instance: instance ?? "",
        retrievable,
        value: asNumber(state?.value),
        min: min ?? 0,
        max: max ?? 100,
        precision: precision ?? 1,
        unit: asString(parameters?.unit) || null,
      });
      continue;
    }

    if (type === "devices.capabilities.color_setting") {
      const stateInstance = asString(state?.instance);
      const temperature =
        asRecord(parameters?.temperature_k) ?? asRecord(parameters?.temperature);
      if (parameters?.temperature_k != null || parameters?.temperature != null) {
        capabilities.push({
          kind: "temperature_k",
          retrievable,
          value:
            stateInstance === "temperature_k" || stateInstance === "temperature"
              ? asNumber(state?.value)
              : null,
          min: asNumber(temperature?.min) ?? 2700,
          max: asNumber(temperature?.max) ?? 6500,
        });
      }
      if (asString(parameters?.color_model) === "rgb") {
        const rgb = asNumber(state?.value);
        capabilities.push({
          kind: "color_rgb",
          retrievable,
          value:
            stateInstance === "rgb" &&
            rgb !== null &&
            rgb >= 0 &&
            rgb <= 0xffffff
              ? Math.round(rgb)
              : null,
        });
      }
      if (asString(parameters?.color_model) === "hsv") {
        const hsv = asRecord(state?.value);
        const h = asNumber(hsv?.h);
        const s = asNumber(hsv?.s);
        const v = asNumber(hsv?.v);
        const valid =
          stateInstance === "hsv" &&
          h !== null &&
          s !== null &&
          v !== null &&
          h >= 0 &&
          h <= 360 &&
          s >= 0 &&
          s <= 100 &&
          v >= 0 &&
          v <= 100;
        capabilities.push({
          kind: "color_hsv",
          retrievable,
          value: valid ? { h: h as number, s: s as number, v: v as number } : null,
        });
      }
      const scenes = asArray(asRecord(parameters?.color_scene)?.scenes);
      if (scenes.length > 0) {
        const sceneIds: string[] = [];
        for (const scene of scenes) {
          const id = asString(asRecord(scene)?.id) ?? asString(scene);
          if (id !== null) sceneIds.push(id);
        }
        if (sceneIds.length > 0) {
          capabilities.push({
            kind: "color_scene",
            retrievable,
            value:
              stateInstance === "scene" && typeof state?.value === "string"
                ? state.value
                : null,
            scenes: sceneIds,
          });
        }
      }
      continue;
    }

    if (type === "devices.capabilities.mode") {
      const modes: string[] = [];
      for (const mode of asArray(parameters?.modes)) {
        const value = asString(asRecord(mode)?.value) ?? asString(mode);
        if (value !== null) modes.push(value);
      }
      capabilities.push({
        kind: "mode",
        instance:
          asString(parameters?.instance) ?? asString(state?.instance) ?? "",
        retrievable,
        value: asString(state?.value),
        modes,
      });
      continue;
    }

    if (type === "devices.capabilities.toggle") {
      capabilities.push({
        kind: "toggle",
        instance:
          asString(parameters?.instance) ?? asString(state?.instance) ?? "",
        retrievable,
        value: asBoolean(state?.value),
      });
    }
  }
  return capabilities;
}

function normalizeProperties(entries: unknown[]): SmartHomeProperty[] {
  const properties: SmartHomeProperty[] = [];
  for (const entry of entries) {
    const property = asRecord(entry);
    if (property === null) continue;
    const type = asString(property.type) ?? "";
    const parameters = asRecord(property.parameters);
    const state = asRecord(property.state);
    const instance = asString(parameters?.instance) ?? asString(state?.instance);
    if (instance === null) continue;
    const kind = type === "devices.properties.event" ? "event" : "float";
    const rawValue = state?.value;
    const value =
      typeof rawValue === "number" || typeof rawValue === "string" ? rawValue : null;
    properties.push({
      instance,
      kind,
      value: typeof value === "number" && !Number.isFinite(value) ? null : value,
      unit: asString(parameters?.unit),
    });
  }
  return properties;
}
