import { describe, expect, it } from "vitest";
import {
  OfficialYandexProvider,
  RateLimitError,
  serializeAction,
} from "../src/provider/official-yandex";
import type { SmartHomeAction } from "../src/shared/schema";

const TOKEN = "secret-token-value-123";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function makeFetch(
  responder: (call: Call) => unknown | Promise<unknown>,
): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    const result = await responder(call);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-trace-token": "Authorization: Bearer leaked-token",
      },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function provider(fetchImpl: typeof fetch, extra: Partial<{ timeoutMs: number; baseUrl: string }> = {}) {
  return new OfficialYandexProvider({ token: TOKEN, fetchImpl, ...extra });
}

const userInfo = {
  status: "ok",
  households: [{ id: "hh-1", name: "Дом" }],
  rooms: [
    {
      id: "room-1",
      name: "Кухня",
      household_id: "hh-1",
      devices: [{ id: "dev-room-array" }],
    },
  ],
  groups: [
    {
      id: "group-1",
      name: "Люстры",
      type: "devices.types.light",
      household_id: "hh-1",
      capabilities: [
        { type: "devices.capabilities.on_off", retrievable: true, state: { instance: "on", value: true } },
      ],
      devices: [{ id: "dev-light" }, { id: "dev-room-array" }],
    },
  ],
  scenarios: [
    { id: "scn-1", name: "Утро", is_active: true, icon: "sun" },
    { id: "scn-2", name: "Ночь", is_active: false },
  ],
  devices: [
    {
      id: "dev-light",
      name: "Люстра",
      type: "devices.types.light",
      room: "room-1",
      household_id: "hh-1",
      groups: [{ id: "group-1" }],
      capabilities: [
        { type: "devices.capabilities.on_off", retrievable: true, state: { instance: "on", value: true } },
        {
          type: "devices.capabilities.range",
          retrievable: true,
          parameters: { instance: "brightness", min: 1, max: 100, precision: 1 },
          state: { instance: "brightness", value: 60 },
        },
        {
          type: "devices.capabilities.color_setting",
          retrievable: true,
          parameters: {
            temperature_k: { min: 2700, max: 6500 },
            color_model: "rgb",
            color_scene: { scenes: [{ id: "reading" }, { id: "night" }] },
          },
          state: { instance: "temperature_k", value: 3400, last_updated: 1700000000 },
        },
      ],
      properties: [],
    },
    {
      id: "dev-hsv",
      name: "Лампа HSV",
      type: "devices.types.light",
      room_id: "room-1",
      capabilities: [
        {
          type: "devices.capabilities.color_setting",
          retrievable: true,
          parameters: { color_model: "hsv" },
          state: { instance: "hsv", value: { h: 120, s: 50, v: 100 } },
        },
        { type: "devices.capabilities.on_off", retrievable: false, state: null },
      ],
    },
    {
      id: "dev-room-array",
      name: "Чайник",
      type: "devices.types.cooking.kettle",
      household_id: "hh-1",
      capabilities: [],
      properties: [
        {
          type: "devices.properties.float",
          parameters: { instance: "temperature", unit: "celsius" },
          state: { instance: "temperature", value: 87.5 },
        },
      ],
    },
    {
      id: "dev-socket",
      name: "Розетка",
      type: "devices.types.socket",
      capabilities: [
        { type: "devices.capabilities.on_off", retrievable: true, parameters: { split: true }, state: { instance: "on", value: false } },
      ],
      properties: [
        { type: "devices.properties.float", parameters: { instance: "power", unit: "watt" }, state: { instance: "power", value: 42 } },
        { type: "devices.properties.float", parameters: { instance: "voltage", unit: "volt" }, state: { instance: "voltage", value: 229.5 } },
        { type: "devices.properties.float", parameters: { instance: "amperage", unit: "ampere" }, state: { instance: "amperage", value: 0.18 } },
      ],
    },
    {
      id: "dev-switch",
      name: "Реле",
      type: "devices.types.switch",
      capabilities: [
        { type: "devices.capabilities.mode", retrievable: true, parameters: { instance: "program", modes: [{ value: "eco" }, { value: "turbo" }] }, state: { instance: "program", value: "eco" } },
        { type: "devices.capabilities.toggle", retrievable: true, parameters: { instance: "backlight" }, state: { instance: "backlight", value: true } },
        { type: "devices.capabilities.range", retrievable: true, parameters: { instance: "channel", min: 0, max: 10, precision: 1, unit: "" }, state: { instance: "channel", value: 3 } },
        { type: "devices.capabilities.on_off", retrievable: true },
      ],
      properties: [
        { type: "devices.properties.event", parameters: { instance: "open" }, state: { instance: "open", value: "opened" } },
        { type: "devices.properties.float", state: { instance: "temperature", value: null } },
      ],
    },
  ],
};

describe("OfficialYandexProvider.getSnapshot", () => {
  it("разбирает справочники и устройства", async () => {
    const { fetchImpl, calls } = makeFetch(() => userInfo);
    const snapshot = await provider(fetchImpl).getSnapshot();

    expect(calls[0]?.url).toBe("https://api.iot.yandex.net/v1.0/user/info");
    expect(calls[0]?.init?.method).toBe("GET");
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);

    expect(snapshot.providerId).toBe("yandex-official");
    expect(snapshot.households).toEqual([{ id: "hh-1", name: "Дом" }]);
    expect(snapshot.rooms).toEqual([
      { id: "room-1", name: "Кухня", householdId: "hh-1" },
    ]);
    expect(snapshot.scenarios).toEqual([
      { id: "scn-1", name: "Утро", isActive: true, icon: "sun" },
      { id: "scn-2", name: "Ночь", isActive: false, icon: null },
    ]);
    expect(snapshot.features).toEqual({
      realtimePush: false,
      stationTts: false,
      stationCommands: false,
      scenarios: true,
      groups: true,
    });
    expect(typeof snapshot.fetchedAt).toBe("number");

    const byId = new Map(snapshot.devices.map((device) => [device.id, device]));

    const light = byId.get("dev-light")!;
    expect(light.category).toBe("light");
    expect(light.roomId).toBe("room-1");
    expect(light.householdId).toBe("hh-1");
    expect(light.groupIds).toEqual(["group-1"]);
    expect(light.lastUpdated).toBe(1700000000);
    expect(light.capabilities).toEqual([
      { kind: "on_off", retrievable: true, split: false, on: true },
      { kind: "brightness", retrievable: true, value: 60, min: 1, max: 100, precision: 1 },
      { kind: "temperature_k", retrievable: true, value: 3400, min: 2700, max: 6500 },
      { kind: "color_rgb", retrievable: true, value: null },
      { kind: "color_scene", retrievable: true, value: null, scenes: ["reading", "night"] },
    ]);

    const hsv = byId.get("dev-hsv")!;
    expect(hsv.roomId).toBe("room-1");
    expect(hsv.householdId).toBe("hh-1");
    expect(hsv.capabilities).toEqual([
      { kind: "color_hsv", retrievable: true, value: { h: 120, s: 50, v: 100 } },
      { kind: "on_off", retrievable: false, split: false, on: null },
    ]);

    const kettle = byId.get("dev-room-array")!;
    expect(kettle.category).toBe("other");
    expect(kettle.roomId).toBe("room-1");
    expect(kettle.groupIds).toEqual(["group-1"]);
    expect(kettle.properties).toEqual([
      { instance: "temperature", kind: "float", value: 87.5, unit: "celsius" },
    ]);

    const socket = byId.get("dev-socket")!;
    expect(socket.category).toBe("socket");
    expect(socket.capabilities).toEqual([
      { kind: "on_off", retrievable: true, split: true, on: false },
    ]);
    expect(socket.properties.map((property) => property.instance)).toEqual([
      "power",
      "voltage",
      "amperage",
    ]);
    expect(socket.properties.map((property) => property.value)).toEqual([42, 229.5, 0.18]);

    const relay = byId.get("dev-switch")!;
    expect(relay.category).toBe("switch");
    expect(relay.capabilities).toContainEqual({
      kind: "mode",
      instance: "program",
      retrievable: true,
      value: "eco",
      modes: ["eco", "turbo"],
    });
    expect(relay.capabilities).toContainEqual({
      kind: "toggle",
      instance: "backlight",
      retrievable: true,
      value: true,
    });
    expect(relay.capabilities).toContainEqual({
      kind: "range",
      instance: "channel",
      retrievable: true,
      value: 3,
      min: 0,
      max: 10,
      precision: 1,
      unit: null,
    });
    expect(relay.capabilities).toContainEqual({
      kind: "on_off",
      retrievable: true,
      split: false,
      on: null,
    });
    expect(relay.properties).toEqual([
      { instance: "open", kind: "event", value: "opened", unit: null },
      { instance: "temperature", kind: "float", value: null, unit: null },
    ]);
    expect(relay.lastUpdated).toBeNull();

    expect(snapshot.groups).toEqual([
      {
        id: "group-1",
        name: "Люстры",
        type: "devices.types.light",
        category: "light",
        householdId: "hh-1",
        deviceIds: ["dev-light", "dev-room-array"],
        capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
      },
    ]);
  });

  it("выдаёт ошибку при status != ok, не раскрывая токен", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "error",
      error_code: "UNAUTHORIZED",
      error_message: `bad token ${TOKEN}`,
    }));
    await expect(provider(fetchImpl).getSnapshot()).rejects.toThrow(/UNAUTHORIZED/u);
    try {
      await provider(fetchImpl).getSnapshot();
    } catch (error) {
      expect(String(error)).not.toContain(TOKEN);
    }
  });

  it("читает диапазон из вложенного parameters.range", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "ok",
      devices: [
        {
          id: "dev-nested",
          name: "Лампа",
          type: "devices.types.light",
          capabilities: [
            {
              type: "devices.capabilities.range",
              retrievable: true,
              parameters: {
                instance: "brightness",
                unit: "unit.percent",
                range: { min: 10, max: 100, precision: 5 },
              },
              state: { instance: "brightness", value: 40 },
            },
            {
              type: "devices.capabilities.range",
              retrievable: true,
              parameters: {
                instance: "volume",
                range: { min: 0, max: 20, precision: 2 },
              },
              state: { instance: "volume", value: 8 },
            },
          ],
        },
      ],
    }));
    const snapshot = await provider(fetchImpl).getSnapshot();
    expect(snapshot.devices[0]?.capabilities).toEqual([
      { kind: "brightness", retrievable: true, value: 40, min: 10, max: 100, precision: 5 },
      {
        kind: "range",
        instance: "volume",
        retrievable: true,
        value: 8,
        min: 0,
        max: 20,
        precision: 2,
        unit: null,
      },
    ]);
  });

  it("читает online/offline/unknown из device.state", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "ok",
      devices: [
        { id: "dev-on", name: "Онлайн", type: "devices.types.light", state: "online" },
        { id: "dev-off", name: "Оффлайн", type: "devices.types.light", state: "offline" },
        { id: "dev-not-found", name: "Не найден", type: "devices.types.light", state: "not_found" },
        { id: "dev-unreachable", name: "Недоступен", type: "devices.types.light", state: "unreachable" },
        { id: "dev-error", name: "Ошибка", type: "devices.types.light", state: "error" },
        { id: "dev-unknown", name: "Без состояния", type: "devices.types.light" },
      ],
    }));
    const snapshot = await provider(fetchImpl).getSnapshot();
    const byId = new Map(snapshot.devices.map((device) => [device.id, device]));
    expect(byId.get("dev-on")?.connectionState).toBe("online");
    expect(byId.get("dev-off")?.connectionState).toBe("offline");
    expect(byId.get("dev-not-found")?.connectionState).toBe("offline");
    expect(byId.get("dev-unreachable")?.connectionState).toBe("offline");
    expect(byId.get("dev-error")?.connectionState).toBe("offline");
    expect(byId.get("dev-unknown")?.connectionState).toBe("unknown");
  });
});

describe("сериализация действий", () => {
  it("преобразует все виды действий", () => {
    const actions: SmartHomeAction[] = [
      { kind: "on_off", on: true },
      { kind: "brightness", value: 55 },
      { kind: "temperature_k", value: 4000 },
      { kind: "color_rgb", value: 0x112233 },
      { kind: "color_hsv", h: 10, s: 20, v: 30 },
      { kind: "color_scene", scene: "reading" },
      { kind: "range", instance: "channel", value: 2 },
      { kind: "mode", instance: "program", value: "eco" },
      { kind: "toggle", instance: "backlight", value: false },
    ];
    expect(actions.map(serializeAction)).toEqual([
      { type: "devices.capabilities.on_off", state: { instance: "on", value: true } },
      { type: "devices.capabilities.range", state: { instance: "brightness", value: 55 } },
      { type: "devices.capabilities.color_setting", state: { instance: "temperature_k", value: 4000 } },
      { type: "devices.capabilities.color_setting", state: { instance: "rgb", value: 0x112233 } },
      { type: "devices.capabilities.color_setting", state: { instance: "hsv", value: { h: 10, s: 20, v: 30 } } },
      { type: "devices.capabilities.color_setting", state: { instance: "scene", value: "reading" } },
      { type: "devices.capabilities.range", state: { instance: "channel", value: 2 } },
      { type: "devices.capabilities.mode", state: { instance: "program", value: "eco" } },
      { type: "devices.capabilities.toggle", state: { instance: "backlight", value: false } },
    ]);
  });

  it("отправляет команду устройства и принимает успех", async () => {
    const { fetchImpl, calls } = makeFetch(() => ({ status: "ok", devices: [] }));
    const result = await provider(fetchImpl).executeDeviceAction("dev-1", [
      { kind: "on_off", on: true },
    ]);
    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe("https://api.iot.yandex.net/v1.0/devices/actions");
    expect(calls[0]?.init?.method).toBe("POST");
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      devices: [
        {
          id: "dev-1",
          actions: [
            { type: "devices.capabilities.on_off", state: { instance: "on", value: true } },
          ],
        },
      ],
    });
  });

  it("отправляет команду группы", async () => {
    const { fetchImpl, calls } = makeFetch(() => ({ status: "ok", devices: [] }));
    const result = await provider(fetchImpl).executeGroupAction("group 1", [
      { kind: "brightness", value: 70 },
    ]);
    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe(
      "https://api.iot.yandex.net/v1.0/groups/group%201/actions",
    );
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      actions: [
        { type: "devices.capabilities.range", state: { instance: "brightness", value: 70 } },
      ],
    });
  });

  it("запускает сценарий без тела", async () => {
    const { fetchImpl, calls } = makeFetch(() => ({ status: "ok" }));
    const result = await provider(fetchImpl).runScenario("scn 1");
    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe(
      "https://api.iot.yandex.net/v1.0/scenarios/scn%201/actions",
    );
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it("ловит ошибку в action_result", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "ok",
      devices: [
        {
          id: "dev-1",
          capabilities: [
            {
              type: "devices.capabilities.on_off",
              state: {
                instance: "on",
                action_result: { status: "ERROR", error_code: "DEVICE_UNREACHABLE" },
              },
            },
          ],
        },
      ],
    }));
    const result = await provider(fetchImpl).executeDeviceAction("dev-1", [
      { kind: "on_off", on: true },
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("DEVICE_UNREACHABLE");
  });

  it("ловит status: error в ответе действий", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "error",
      error_code: "INVALID_ACTION",
      error_message: "unsupported capability",
    }));
    const result = await provider(fetchImpl).executeGroupAction("g", [
      { kind: "on_off", on: false },
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("unsupported capability");
  });

  it("вырезает токен из error_message в action_result", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "ok",
      devices: [
        {
          id: "dev-1",
          capabilities: [
            {
              type: "devices.capabilities.on_off",
              state: {
                instance: "on",
                action_result: {
                  status: "ERROR",
                  error_code: "DEVICE_UNREACHABLE",
                  error_message: `request failed for Bearer ${TOKEN} and ${TOKEN}`,
                },
              },
            },
          ],
        },
      ],
    }));
    const result = await provider(fetchImpl).executeDeviceAction("dev-1", [
      { kind: "on_off", on: true },
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).not.toContain(TOKEN);
    expect(result.error).toContain("request failed for Bearer ***");
  });
});

describe("ошибки транспорта", () => {
  it("401 без утечки токена", async () => {
    const { fetchImpl } = makeFetch(
      () => new Response(JSON.stringify({ error: TOKEN }), { status: 401 }),
    );
    await expect(provider(fetchImpl).getSnapshot()).rejects.toThrow(
      "Недействительный OAuth-токен или отсутствуют права iot:view / iot:control",
    );
    try {
      await provider(fetchImpl).getSnapshot();
    } catch (error) {
      expect(String(error)).not.toContain(TOKEN);
      expect(JSON.stringify(error)).not.toContain(TOKEN);
    }
  });

  it("429 и 500 дают понятные сообщения", async () => {
    const rate = makeFetch(() => new Response("{}", { status: 429 }));
    await expect(provider(rate.fetchImpl).getSnapshot()).rejects.toThrow(
      "Превышен лимит запросов к API Яндекса. Повторите через несколько секунд.",
    );
    const broken = makeFetch(() => new Response("{}", { status: 503 }));
    await expect(provider(broken.fetchImpl).getSnapshot()).rejects.toThrow(
      "Сервис Умного дома Яндекса временно недоступен.",
    );
  });

  it("сетевой сбой", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(provider(failing).getSnapshot()).rejects.toThrow(
      "Не удалось подключиться к api.iot.yandex.net.",
    );
  });

  it("таймаут", async () => {
    const hanging = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as unknown as typeof fetch;
    await expect(provider(hanging, { timeoutMs: 10 }).getSnapshot()).rejects.toThrow(
      "Таймаут запроса к api.iot.yandex.net.",
    );
  });

  it("testConnection считает устройства и сценарии", async () => {
    const { fetchImpl } = makeFetch(() => userInfo);
    const result = await provider(fetchImpl).testConnection();
    expect(result.ok).toBe(true);
    expect(result.deviceCount).toBe(5);
    expect(result.scenarioCount).toBe(2);
  });

  it("соблюдает baseUrl без слэша на конце", async () => {
    const { fetchImpl, calls } = makeFetch(() => userInfo);
    await provider(fetchImpl, { baseUrl: "http://localhost:4010/" }).getSnapshot();
    expect(calls[0]?.url).toBe("http://localhost:4010/v1.0/user/info");
  });
});

describe("пакетные команды и состояние устройства", () => {
  it("отправляет один POST со всеми устройствами и собирает offlineDeviceIds", async () => {
    const { fetchImpl, calls } = makeFetch(() => ({
      status: "ok",
      devices: [
        {
          id: "dev-1",
          capabilities: [
            {
              type: "devices.capabilities.on_off",
              state: {
                instance: "on",
                action_result: { status: "ERROR", error_code: "DEVICE_UNREACHABLE" },
              },
            },
          ],
        },
        {
          id: "dev-2",
          capabilities: [
            {
              type: "devices.capabilities.on_off",
              state: {
                instance: "on",
                action_result: { status: "OK" },
              },
            },
          ],
        },
      ],
    }));

    const result = await provider(fetchImpl).executeBatchDeviceAction(
      ["dev-1", "dev-2"],
      [{ kind: "on_off", on: true }],
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.iot.yandex.net/v1.0/devices/actions");
    expect(calls[0]?.init?.method).toBe("POST");
    const payload = JSON.parse(String(calls[0]?.init?.body)) as {
      devices: Array<{ id: string; actions: unknown[] }>;
    };
    expect(payload.devices.map((device) => device.id)).toEqual(["dev-1", "dev-2"]);
    expect(payload.devices[0]?.actions).toEqual([
      { type: "devices.capabilities.on_off", state: { instance: "on", value: true } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("DEVICE_UNREACHABLE");
    expect(result.offlineDeviceIds).toEqual(["dev-1"]);
  });

  it("возвращает успех, когда все устройства выполнили команду", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "ok",
      devices: [{ id: "dev-1", capabilities: [] }],
    }));
    const result = await provider(fetchImpl).executeBatchDeviceAction(
      ["dev-1"],
      [{ kind: "on_off", on: false }],
    );
    expect(result).toEqual({ ok: true, offlineDeviceIds: [] });
  });

  it("читает состояние online/offline из /devices/:id", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.url.endsWith("/v1.0/devices/on-1")) {
        return { status: "ok", state: "online" };
      }
      if (call.url.endsWith("/v1.0/devices/off-1")) {
        return { status: "ok", payload: { state: "offline" } };
      }
      return { status: "ok" };
    });
    const instance = provider(fetchImpl);
    await expect(instance.getDeviceState("on-1")).resolves.toBe("online");
    await expect(instance.getDeviceState("off-1")).resolves.toBe("offline");
    await expect(instance.getDeviceState("unknown-1")).resolves.toBe("unknown");
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.iot.yandex.net/v1.0/devices/on-1",
      "https://api.iot.yandex.net/v1.0/devices/off-1",
      "https://api.iot.yandex.net/v1.0/devices/unknown-1",
    ]);
  });

  it("бросает RateLimitError на 429", async () => {
    const { fetchImpl } = makeFetch(
      () => new Response("{}", { status: 429 }),
    );
    const instance = provider(fetchImpl);
    await expect(instance.getDeviceState("dev-1")).rejects.toBeInstanceOf(
      RateLimitError,
    );
    try {
      await instance.getDeviceState("dev-1");
    } catch (error) {
      expect((error as RateLimitError).isRateLimit).toBe(true);
      expect(String(error)).not.toContain(TOKEN);
    }
  });

  it("возвращает offline при 404 от /devices/:id", async () => {
    const { fetchImpl } = makeFetch(() => new Response("{}", { status: 404 }));
    const instance = provider(fetchImpl);
    await expect(instance.getDeviceDetails("ghost")).resolves.toEqual({
      connectionState: "offline",
    });
    await expect(instance.getDeviceState("ghost")).resolves.toBe("offline");
  });

  it("возвращает capabilities и lastUpdated из /devices/:id", async () => {
    const { fetchImpl } = makeFetch(() => ({
      status: "ok",
      state: "online",
      capabilities: [
        {
          type: "devices.capabilities.on_off",
          retrievable: true,
          state: { instance: "on", value: true, last_updated: 1700000001 },
        },
        {
          type: "devices.capabilities.range",
          retrievable: true,
          parameters: { instance: "brightness", min: 1, max: 100, precision: 1 },
          state: { instance: "brightness", value: 35 },
        },
      ],
      properties: [],
    }));
    const details = await provider(fetchImpl).getDeviceDetails("dev-1");
    expect(details.connectionState).toBe("online");
    expect(details.capabilities).toEqual([
      { kind: "on_off", retrievable: true, split: false, on: true },
      { kind: "brightness", retrievable: true, value: 35, min: 1, max: 100, precision: 1 },
    ]);
    expect(details.lastUpdated).toBe(1700000001);
  });

  it("распознаёт not_found и unreachable как offline в /devices/:id", async () => {
    const { fetchImpl } = makeFetch((call) => ({
      status: "ok",
      state: call.url.endsWith("not-found")
        ? "not_found"
        : call.url.endsWith("unreachable")
          ? "unreachable"
          : "online",
    }));
    const instance = provider(fetchImpl);
    await expect(instance.getDeviceDetails("not-found")).resolves.toEqual({
      connectionState: "offline",
    });
    await expect(instance.getDeviceDetails("unreachable")).resolves.toEqual({
      connectionState: "offline",
    });
  });
});
