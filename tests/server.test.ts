import { describe, expect, it } from "vitest";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
} from "@get-bb/plugin-sdk/testing";
import type { FakePluginHost } from "@get-bb/plugin-sdk/testing";
import { createPlugin } from "../server";
import type { SmartHomeSnapshot } from "../src/shared/schema";

const TOKEN = "yandex-secret-token-abc123";


interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function mockFetch(options: {
  userInfo?: unknown;
  actions?: unknown;
  status?: number;
  deviceState?: (deviceId: string, call: RecordedCall) => unknown | Promise<unknown>;
  onCall?: (call: RecordedCall) => void;
} = {}): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    options.onCall?.(call);
    if (options.status !== undefined && options.status !== 200) {
      return new Response(JSON.stringify({ error: "nope" }), { status: options.status });
    }
    if (call.url.endsWith("/v1.0/user/info")) {
      return jsonResponse(options.userInfo ?? userInfoPayload);
    }
    if (
      call.init?.method === "GET" &&
      call.url.includes("/v1.0/devices/")
    ) {
      const deviceId = decodeURIComponent(
        call.url.slice(call.url.indexOf("/v1.0/devices/") + "/v1.0/devices/".length),
      );
      const result = await options.deviceState?.(deviceId, call);
      if (result instanceof Response) return result;
      return jsonResponse(result ?? { status: "ok", state: "online" });
    }
    return jsonResponse(options.actions ?? { status: "ok", devices: [] });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const userInfoPayload = {
  status: "ok",
  households: [{ id: "hh", name: "Дом" }],
  rooms: [{ id: "room", name: "Кухня", household_id: "hh", devices: [] }],
  groups: [],
  scenarios: [{ id: "scn-1", name: "Утро", is_active: false }],
  devices: [
    {
      id: "dev-1",
      name: "Люстра",
      type: "devices.types.light",
      room: "room",
      capabilities: [
        { type: "devices.capabilities.on_off", retrievable: true, state: { instance: "on", value: true } },
      ],
    },
  ],
};

async function load(options: {
  settings?: Record<string, string | number | boolean>;
  fetch?: ReturnType<typeof mockFetch>;
  probeOnlineStates?: boolean;
  kv?: Record<string, unknown>;
} = {}): Promise<{ host: FakePluginHost; calls: RecordedCall[] }> {
  const mock = options.fetch ?? mockFetch();
  const host = createFakePluginHost({
    pluginId: "alice-smart-home",
    ...(options.settings === undefined ? {} : { settings: options.settings }),
  });
  for (const [key, value] of Object.entries(options.kv ?? {})) {
    await host.bb.storage.kv.set(key, value);
  }
  await createPlugin({
    fetchImpl: mock.fetchImpl,
    probeOnlineStates: options.probeOnlineStates ?? false,
  })(host.bb);
  return { host, calls: mock.calls };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("Условие не выполнилось за отведённое время");
    }
    await sleep(10);
  }
}

function deviceGetCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(
    (call) =>
      call.init?.method === "GET" && call.url.includes("/v1.0/devices/"),
  );
}

describe("плагин без токена", () => {
  it("getStatus сообщает, что не настроено", async () => {
    const { host } = await load();
    const status = await host.harness.behavior.callRpc("getStatus");
    expect(status).toEqual({
      configured: false,
      providerId: "yandex-official",
      pollIntervalSec: 15,
      showOtherDevices: true,
      hideOfflineDevices: true,
      hideSensors: true,
    });
  });

  it("getSnapshot возвращает пустой снимок без ошибки", async () => {
    const { host, calls } = await load();
    const result = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      configured: boolean;
      snapshot: unknown;
      error: unknown;
    };
    expect(result.configured).toBe(false);
    expect(result.snapshot).toBeNull();
    expect(result.error).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("testConnection подсказывает добавить токен", async () => {
    const { host } = await load();
    const result = (await host.harness.behavior.callRpc("testConnection")) as {
      ok: boolean;
      error?: string;
    };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("OAuth-токен");
  });

  it("экшены без токена возвращают понятную ошибку", async () => {
    const { host } = await load();
    const action = (await host.harness.behavior.callRpc("deviceAction", {
      deviceId: "dev-1",
      actions: [{ kind: "on_off", on: true }],
    })) as { ok: boolean; error?: string };
    expect(action.ok).toBe(false);
    expect(action.error).toContain("OAuth-токен");
  });
});

describe("плагин с токеном", () => {
  const settings = { oauthToken: TOKEN };

  it("getSnapshot отдаёт нормализованные данные", async () => {
    const { host } = await load({ settings });
    const result = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      configured: boolean;
      snapshot: SmartHomeSnapshot;
      favorites: { deviceIds: string[] };
      error: unknown;
    };
    expect(result.configured).toBe(true);
    expect(result.error).toBeNull();
    expect(result.snapshot.devices[0]?.name).toBe("Люстра");
    expect(result.snapshot.scenarios[0]?.id).toBe("scn-1");
    expect(result.favorites).toEqual({ deviceIds: [], groupIds: [], scenarioIds: [] });
  });

  it("кэширует снимок и force обходит кэш", async () => {
    const mock = mockFetch();
    const { host } = await load({ settings, fetch: mock });
    await host.harness.behavior.callRpc("getSnapshot", {});
    await host.harness.behavior.callRpc("getSnapshot", {});
    expect(mock.calls).toHaveLength(1);
    await host.harness.behavior.callRpc("getSnapshot", { force: true });
    expect(mock.calls).toHaveLength(2);
  });

  it("дедуплицирует одновременные запросы", async () => {
    const mock = mockFetch();
    const { host } = await load({ settings, fetch: mock });
    await Promise.all([
      host.harness.behavior.callRpc("getSnapshot", {}),
      host.harness.behavior.callRpc("getSnapshot", {}),
      host.harness.behavior.callRpc("getSnapshot", {}),
    ]);
    expect(mock.calls).toHaveLength(1);
  });

  it("возвращает кэш и ошибку, если апстрим упал после успеха", async () => {
    let healthy = true;
    const mock = mockFetch({
      get userInfo() {
        return healthy ? userInfoPayload : undefined;
      },
      onCall: () => {
        if (!healthy) throw new TypeError("network down");
      },
    });
    const { host } = await load({ settings, fetch: mock });
    const first = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      snapshot: SmartHomeSnapshot | null;
    };
    expect(first.snapshot?.devices).toHaveLength(1);

    healthy = false;
    const second = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot | null; error: string | null };
    expect(second.error).toBe("Не удалось подключиться к api.iot.yandex.net.");
    expect(second.snapshot?.devices).toHaveLength(1);
  });

  it("инвалидирует кэш и публикует сигнал после deviceAction", async () => {
    const mock = mockFetch();
    const { host } = await load({ settings, fetch: mock });
    await host.harness.behavior.callRpc("getSnapshot", {});
    const result = (await host.harness.behavior.callRpc("deviceAction", {
      deviceId: "dev-1",
      actions: [{ kind: "on_off", on: true }],
    })) as { ok: boolean };

    expect(result.ok).toBe(true);
    const signals = host.harness.inspection.realtimeSignals;
    expect(signals.at(-1)).toEqual({
      channel: "state-changed",
      payload: { reason: "device-action" },
    });

    await host.harness.behavior.callRpc("getSnapshot", {});
    expect(mock.calls.filter((call) => call.url.endsWith("/user/info"))).toHaveLength(2);
  });

  it("groupAction и runScenario тоже инвалидируют кэш", async () => {
    const mock = mockFetch();
    const { host } = await load({ settings, fetch: mock });
    await host.harness.behavior.callRpc("getSnapshot", {});
    await host.harness.behavior.callRpc("groupAction", {
      groupId: "group-1",
      actions: [{ kind: "brightness", value: 50 }],
    });
    await host.harness.behavior.callRpc("runScenario", { scenarioId: "scn-1" });
    await host.harness.behavior.callRpc("getSnapshot", {});

    const reasons = host.harness.inspection.realtimeSignals.map(
      (signal) => (signal.payload as { reason: string }).reason,
    );
    expect(reasons).toEqual(["group-action", "scenario"]);
    expect(mock.calls.filter((call) => call.url.endsWith("/user/info"))).toHaveLength(2);
  });

  it("пробрасывает ошибку выполнения команды без токена", async () => {
    const mock = mockFetch({
      actions: {
        status: "ok",
        devices: [
          {
            id: "dev-1",
            capabilities: [
              {
                type: "devices.capabilities.on_off",
                state: { instance: "on", action_result: { status: "ERROR", error_code: "OFFLINE" } },
              },
            ],
          },
        ],
      },
    });
    const { host } = await load({ settings, fetch: mock });
    const result = (await host.harness.behavior.callRpc("deviceAction", {
      deviceId: "dev-1",
      actions: [{ kind: "on_off", on: true }],
    })) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("OFFLINE");
    expect(result.error).not.toContain(TOKEN);
  });

  it("testConnection возвращает счётчики", async () => {
    const { host } = await load({ settings });
    const result = (await host.harness.behavior.callRpc("testConnection")) as {
      ok: boolean;
      deviceCount: number;
      scenarioCount: number;
    };
    expect(result).toEqual({ ok: true, deviceCount: 1, scenarioCount: 1 });
  });

  it("401 маскируется и не раскрывает токен", async () => {
    const mock = mockFetch({ status: 401 });
    const { host } = await load({ settings, fetch: mock });
    const result = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      error: string;
    };
    expect(result.error).toBe(
      "Недействительный OAuth-токен или отсутствуют права iot:view / iot:control",
    );
    const everything = JSON.stringify([
      result,
      host.harness.inspection.logEntries,
      host.harness.inspection.realtimeSignals,
    ]);
    expect(everything).not.toContain(TOKEN);
  });
});

describe("избранное", () => {
  it("переключается и сохраняется в KV", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    const first = (await host.harness.behavior.callRpc("toggleFavorite", {
      kind: "device",
      id: "dev-1",
    })) as { favorites: { deviceIds: string[] } };
    expect(first.favorites.deviceIds).toEqual(["dev-1"]);
    expect(await host.bb.storage.kv.get("favorites")).toEqual({
      deviceIds: ["dev-1"],
      groupIds: [],
      scenarioIds: [],
    });
    expect(host.harness.inspection.realtimeSignals.at(-1)).toEqual({
      channel: "state-changed",
      payload: { reason: "favorites" },
    });

    const second = (await host.harness.behavior.callRpc("toggleFavorite", {
      kind: "device",
      id: "dev-1",
    })) as { favorites: { deviceIds: string[] } };
    expect(second.favorites.deviceIds).toEqual([]);
  });

  it("добавляет группы и сценарии", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    await host.harness.behavior.callRpc("toggleFavorite", { kind: "group", id: "g1" });
    const result = (await host.harness.behavior.callRpc("toggleFavorite", {
      kind: "scenario",
      id: "s1",
    })) as { favorites: Record<string, string[]> };
    expect(result.favorites).toEqual({
      deviceIds: [],
      groupIds: ["g1"],
      scenarioIds: ["s1"],
    });
  });

  it("устойчив к испорченному значению в KV", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    await host.bb.storage.kv.set("favorites", { broken: true });
    const result = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      favorites: unknown;
    };
    expect(result.favorites).toEqual({ deviceIds: [], groupIds: [], scenarioIds: [] });
  });
});

describe("настройки", () => {
  it("изменение настроек сбрасывает кэш и публикует сигнал", async () => {
    const mock = mockFetch();
    const { host } = await load({ settings: { oauthToken: TOKEN }, fetch: mock });
    await host.harness.behavior.callRpc("getSnapshot", {});
    await host.harness.behavior.setSettings({ pollIntervalSec: 60 });

    expect(host.harness.inspection.realtimeSignals.at(-1)).toEqual({
      channel: "state-changed",
      payload: { reason: "settings" },
    });

    const result = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      pollIntervalSec: number;
    };
    expect(result.pollIntervalSec).toBe(60);
    expect(mock.calls.filter((call) => call.url.endsWith("/user/info"))).toHaveLength(2);
  });

  it("getStatus отражает showOtherDevices", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN, showOtherDevices: false },
    });
    const status = (await host.harness.behavior.callRpc("getStatus")) as {
      showOtherDevices: boolean;
    };
    expect(status.showOtherDevices).toBe(false);
  });

  it("hideSensors по умолчанию true и переключается настройкой", async () => {
    const defaults = await load({ settings: { oauthToken: TOKEN } });
    const defaultStatus = (await defaults.host.harness.behavior.callRpc(
      "getStatus",
    )) as { hideSensors: boolean };
    expect(defaultStatus.hideSensors).toBe(true);
    const defaultSnapshot = (await defaults.host.harness.behavior.callRpc(
      "getSnapshot",
      {},
    )) as { hideSensors: boolean };
    expect(defaultSnapshot.hideSensors).toBe(true);

    const off = await load({ settings: { oauthToken: TOKEN, hideSensors: false } });
    const offStatus = (await off.host.harness.behavior.callRpc("getStatus")) as {
      hideSensors: boolean;
    };
    expect(offStatus.hideSensors).toBe(false);
    const offSnapshot = (await off.host.harness.behavior.callRpc(
      "getSnapshot",
      {},
    )) as { hideSensors: boolean };
    expect(offSnapshot.hideSensors).toBe(false);
  });
});

function probePayload(ids: string[]): unknown {
  return {
    status: "ok",
    households: [{ id: "hh", name: "Дом" }],
    rooms: [],
    groups: [],
    scenarios: [],
    devices: ids.map((id) => ({
      id,
      name: id,
      type: "devices.types.light",
      capabilities: [
        {
          type: "devices.capabilities.on_off",
          retrievable: true,
          state: { instance: "on", value: false },
        },
      ],
    })),
  };
}

describe("пакетные команды", () => {
  it("batchDeviceAction шлёт один запрос, помечает offline и публикует сигнал", async () => {
    const mock = mockFetch({
      actions: {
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
                  },
                },
              },
            ],
          },
        ],
      },
    });
    const { host, calls } = await load({ settings: { oauthToken: TOKEN }, fetch: mock });
    await host.harness.behavior.callRpc("getSnapshot", {});

    const result = (await host.harness.behavior.callRpc("batchDeviceAction", {
      deviceIds: ["dev-1"],
      actions: [{ kind: "on_off", on: true }],
    })) as { ok: boolean; error?: string };

    expect(result.ok).toBe(false);
    expect(result.error).toContain("DEVICE_UNREACHABLE");
    const posts = calls.filter((call) => call.url.endsWith("/v1.0/devices/actions"));
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0]?.init?.body))).toEqual({
      devices: [
        {
          id: "dev-1",
          actions: [
            {
              type: "devices.capabilities.on_off",
              state: { instance: "on", value: true },
            },
          ],
        },
      ],
    });
    expect(host.harness.inspection.realtimeSignals.at(-1)).toEqual({
      channel: "state-changed",
      payload: { reason: "batch-action" },
    });

    const next = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(next.snapshot.devices[0]?.connectionState).toBe("offline");
    expect(
      calls.filter((call) => call.url.endsWith("/user/info")),
    ).toHaveLength(2);
  });
});

describe("оффлайн-устройства и фоновый пробинг", () => {
  it("getStatus и getSnapshot отдают hideOfflineDevices", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN, hideOfflineDevices: false },
    });
    const status = (await host.harness.behavior.callRpc("getStatus")) as {
      hideOfflineDevices: boolean;
    };
    expect(status.hideOfflineDevices).toBe(false);
    const snapshot = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      hideOfflineDevices: boolean;
    };
    expect(snapshot.hideOfflineDevices).toBe(false);
  });

  it("пробинг обновляет connectionState, кэширует и публикует online-probe", async () => {
    const mock = mockFetch({
      userInfo: probePayload(["dev-1", "dev-2"]),
      deviceState: (deviceId) => ({
        status: "ok",
        state: deviceId === "dev-1" ? "online" : "offline",
      }),
    });
    const { host, calls } = await load({
      settings: { oauthToken: TOKEN },
      fetch: mock,
      probeOnlineStates: true,
    });

    const first = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(first.snapshot.devices.map((device) => device.connectionState)).toEqual([
      "unknown",
      "unknown",
    ]);

    await waitUntil(() => deviceGetCalls(calls).length >= 2);
    await sleep(120);

    const second = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    const states = new Map(
      second.snapshot.devices.map((device) => [device.id, device.connectionState]),
    );
    expect(states.get("dev-1")).toBe("online");
    expect(states.get("dev-2")).toBe("offline");

    const reasons = host.harness.inspection.realtimeSignals.map(
      (signal) => (signal.payload as { reason: string }).reason,
    );
    expect(reasons).toContain("online-probe");

    await waitUntil(() => deviceGetCalls(calls).length >= 4);
    await sleep(80);
    expect(deviceGetCalls(calls)).toHaveLength(4);
  });

  it("останавливает пробинг на 429", async () => {
    const mock = mockFetch({
      userInfo: probePayload(["dev-1", "dev-2", "dev-3", "dev-4", "dev-5"]),
      deviceState: () => new Response("{}", { status: 429 }),
    });
    const { host, calls } = await load({
      settings: { oauthToken: TOKEN },
      fetch: mock,
      probeOnlineStates: true,
    });

    await host.harness.behavior.callRpc("getSnapshot", { force: true });
    await waitUntil(() => deviceGetCalls(calls).length >= 2);
    await sleep(200);

    expect(deviceGetCalls(calls)).toHaveLength(2);
    const reasons = host.harness.inspection.realtimeSignals.map(
      (signal) => (signal.payload as { reason: string }).reason,
    );
    expect(reasons).not.toContain("online-probe");
  });

  it("абортит пробинг при dispose", async () => {
    const mock = mockFetch({
      userInfo: probePayload(["dev-1", "dev-2"]),
      deviceState: () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ status: "ok", state: "online" }), 80);
        }),
    });
    const { host, calls } = await load({
      settings: { oauthToken: TOKEN },
      fetch: mock,
      probeOnlineStates: true,
    });

    await host.harness.behavior.callRpc("getSnapshot", { force: true });
    await waitUntil(() => deviceGetCalls(calls).length >= 2);
    await host.harness.lifecycle.dispose();
    await sleep(200);

    const reasons = host.harness.inspection.realtimeSignals.map(
      (signal) => (signal.payload as { reason: string }).reason,
    );
    expect(reasons).not.toContain("online-probe");
  });
});

describe("stale-while-revalidate и персистентность online-состояний", () => {
  it("протухший offline не сбрасывается в unknown", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN },
      kv: {
        "online-states": {
          "dev-1": { state: "offline", checkedAt: Date.now() - 11 * 60_000 },
        },
      },
    });

    const result = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(result.snapshot.devices[0]?.connectionState).toBe("offline");
  });

  it("переживает перезагрузку плагина через KV", async () => {
    const mock = mockFetch({
      deviceState: () => ({ status: "ok", state: "offline" }),
    });
    const first = await load({
      settings: { oauthToken: TOKEN },
      fetch: mock,
      probeOnlineStates: true,
    });
    await first.host.harness.behavior.callRpc("getSnapshot", { force: true });

    let stored: unknown;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      stored = await first.host.bb.storage.kv.get("online-states");
      if (stored !== undefined) break;
      await sleep(10);
    }
    expect(stored).toMatchObject({
      "dev-1": { state: "offline" },
    });

    const second = await load({
      settings: { oauthToken: TOKEN },
      kv: { "online-states": stored },
    });
    const result = (await second.host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(result.snapshot.devices[0]?.connectionState).toBe("offline");
  });

  it("смена pollIntervalSec не сбрасывает кэш, а смена oauthToken сбрасывает", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN },
      kv: {
        "online-states": {
          "dev-1": { state: "offline", checkedAt: Date.now() },
        },
      },
    });

    await host.harness.behavior.setSettings({ pollIntervalSec: 42 });
    const afterPoll = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(afterPoll.snapshot.devices[0]?.connectionState).toBe("offline");

    await host.harness.behavior.setSettings({ oauthToken: "another-token" });
    const afterToken = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(afterToken.snapshot.devices[0]?.connectionState).toBe("unknown");
  });
});

describe("экономия запросов при пробинге", () => {
  it("пропускает хабы без capabilities и датчики при hideSensors", async () => {
    const mock = mockFetch({
      userInfo: {
        status: "ok",
        households: [],
        rooms: [],
        groups: [],
        scenarios: [],
        devices: [
          {
            id: "dev-managed",
            name: "Лампа",
            type: "devices.types.light",
            capabilities: [
              {
                type: "devices.capabilities.on_off",
                retrievable: true,
                state: { instance: "on", value: true },
              },
            ],
          },
          { id: "dev-hub", name: "Хаб", type: "devices.types.hub", capabilities: [] },
          {
            id: "dev-sensor",
            name: "Датчик",
            type: "devices.types.sensor",
            capabilities: [
              {
                type: "devices.capabilities.on_off",
                retrievable: true,
                state: { instance: "on", value: true },
              },
            ],
          },
        ],
      },
      deviceState: () => ({ status: "ok", state: "online" }),
    });
    const { host, calls } = await load({
      settings: { oauthToken: TOKEN, hideSensors: true },
      fetch: mock,
      probeOnlineStates: true,
    });

    await host.harness.behavior.callRpc("getSnapshot", { force: true });
    await waitUntil(() => deviceGetCalls(calls).length >= 1);
    await sleep(300);

    expect(deviceGetCalls(calls).map((call) => call.url)).toEqual([
      "https://api.iot.yandex.net/v1.0/devices/dev-managed",
    ]);
  });

  it("применяет свежие capabilities из ответа пробинга", async () => {
    const mock = mockFetch({
      userInfo: probePayload(["dev-1"]),
      deviceState: () => ({
        status: "ok",
        state: "online",
        capabilities: [
          {
            type: "devices.capabilities.on_off",
            retrievable: true,
            state: { instance: "on", value: true },
          },
        ],
      }),
    });
    const { host, calls } = await load({
      settings: { oauthToken: TOKEN },
      fetch: mock,
      probeOnlineStates: true,
    });

    await host.harness.behavior.callRpc("getSnapshot", { force: true });
    await waitUntil(() => deviceGetCalls(calls).length >= 1);
    await sleep(150);

    const result = (await host.harness.behavior.callRpc("getSnapshot", {
      force: true,
    })) as { snapshot: SmartHomeSnapshot };
    expect(result.snapshot.devices[0]?.connectionState).toBe("online");
    expect(result.snapshot.devices[0]?.capabilities).toContainEqual({
      kind: "on_off",
      retrievable: true,
      split: false,
      on: true,
    });
  });
});

describe("жизненный цикл и контракт", () => {
  it("onDispose очищает состояние без ошибок", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    await expect(host.harness.lifecycle.dispose()).resolves.toBeUndefined();
  });
  it("uses only the public SDK", () => {
    const scan = experimental_scanPublicSdkOnly(process.cwd(), {
      allow: [
        /^react$/u,
        /^react-dom$/u,
        /^@\/components\/ui\/(?:button|icon|input)$/u,
        /^@\/lib\/utils$/u,
        /^sonner$/u,
        /^clsx$/u,
        /^tailwind-merge$/u,
        /^class-variance-authority$/u,
        /^@radix-ui\/react-(?:slot|checkbox|dialog)$/u,
        /^@testing-library\/react$/u,
        /^vitest(?:\/config)?$/u,
      ],
    });
    expect(scan.violations).toEqual([]);
    expect(scan.privateDependencies).toEqual([]);
  });
});
