import { describe, expect, it } from "vitest";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import type { FakePluginHost } from "@get-bb/plugin-sdk/testing";
import { THREAD_NOTIFY_KEY, createPlugin } from "../server";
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

const QUASAR_COOKIE = "Session_id=session-secret-123; L=lang-secret";
const QUASAR_UPDATES_URL = "wss://quasar-updates.example/ws";

const quasarDevicesPayload = {
  status: "ok",
  updates_url: QUASAR_UPDATES_URL,
  devices: [
    {
      id: "iot-station-1",
      name: "Станция",
      state: "online",
      room: { id: "room" },
      household_id: "hh",
      quasar_info: { device_id: "q1", platform: "yandexstation" },
    },
    {
      id: "iot-light-1",
      name: "Лампа",
      state: "online",
      room: { id: "room" },
      household_id: "hh",
    },
  ],
};

function mockQuasarFetch(
  options: {
    devices?: unknown;
    scenarios?: unknown;
    scenarioId?: string;
    failWrites?: boolean;
  } = {},
): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    const url = call.url;
    if (url === "https://yandex.ru/iot") {
      return new Response(`{"csrfToken2":"csrf-test"}`, { status: 200 });
    }
    if (url.includes("/m/v3/user/devices")) {
      return jsonResponse(options.devices ?? quasarDevicesPayload);
    }
    if (url.includes("token_by_sessionid")) {
      return jsonResponse({ access_token: "x-token-test" });
    }
    if (url === "https://oauth.mobile.yandex.net/1/token") {
      return jsonResponse({ access_token: "music-token-test" });
    }
    if (url.includes("glagol/token")) {
      return jsonResponse({ token: "glagol-token-test" });
    }
    if (
      init?.method === "GET" &&
      url.endsWith("https://iot.quasar.yandex.ru/m/user/scenarios")
    ) {
      return jsonResponse({
        status: "ok",
        scenarios: options.scenarios ?? [],
      });
    }
    if (
      init?.method === "POST" &&
      url.endsWith("https://iot.quasar.yandex.ru/m/v4/user/scenarios")
    ) {
      return jsonResponse({
        status: "ok",
        scenario_id: options.scenarioId ?? "scn-test",
      });
    }
    if (options.failWrites === true && init?.method !== "GET") {
      return new Response(JSON.stringify({ error: "nope" }), { status: 401 });
    }
    return jsonResponse({ status: "ok" });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

class FakeSocket {
  readonly sent: string[] = [];
  readonly url: string;
  closed = false;
  private readonly handlers = new Map<string, (...args: unknown[]) => void>();

  constructor(url: string) {
    this.url = url;
  }

  on(event: string, listener: (...args: unknown[]) => void): void {
    this.handlers.set(event, listener);
  }

  send(data: string): void {
    this.sent.push(data);
    let requestId: string | null = null;
    try {
      const parsed = JSON.parse(data) as { id?: unknown };
      if (typeof parsed.id === "string") requestId = parsed.id;
    } catch {
      requestId = null;
    }
    if (requestId !== null) {
      queueMicrotask(() => this.emit("message", JSON.stringify({ id: requestId })));
    }
  }

  close(): void {
    this.closed = true;
  }

  emit(event: string, ...args: unknown[]): void {
    this.handlers.get(event)?.(...args);
  }
}

function fakeWsFactory(): {
  sockets: FakeSocket[];
  factory: (url: string) => FakeSocket;
} {
  const sockets: FakeSocket[] = [];
  return {
    sockets,
    factory: (url: string) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      queueMicrotask(() => socket.emit("open"));
      return socket;
    },
  };
}

function discoveredStations(): {
  deviceId: string;
  platform: string;
  host: string;
  port: number;
}[] {
  return [
    {
      deviceId: "q1",
      platform: "yandexstation",
      host: "192.168.1.10",
      port: 8443,
    },
  ];
}

async function load(options: {
  settings?: Record<string, string | number | boolean>;
  fetch?: ReturnType<typeof mockFetch>;
  probeOnlineStates?: boolean;
  kv?: Record<string, unknown>;
  quasarFetch?: ReturnType<typeof mockQuasarFetch>;
  quasarWs?: ReturnType<typeof fakeWsFactory>;
  quasarDiscover?: () => Promise<
    { deviceId: string; platform: string; host: string; port: number }[]
  >;
  llmFetch?: typeof fetch;
  quasarDelay?: (ms: number, signal?: AbortSignal) => Promise<void>;
  sdk?: Parameters<typeof createFakePluginHost>[0] extends infer O
    ? O extends { sdk?: infer S }
      ? S
      : never
    : never;
} = {}): Promise<{ host: FakePluginHost; calls: RecordedCall[] }> {
  const mock = options.fetch ?? mockFetch();
  const host = createFakePluginHost({
    pluginId: "alice-smart-home",
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.sdk === undefined ? {} : { sdk: options.sdk }),
  });
  for (const [key, value] of Object.entries(options.kv ?? {})) {
    await host.bb.storage.kv.set(key, value);
  }
  await createPlugin({
    fetchImpl: mock.fetchImpl,
    probeOnlineStates: options.probeOnlineStates ?? false,
    ...(options.quasarFetch === undefined
      ? {}
      : { quasarFetchImpl: options.quasarFetch.fetchImpl }),
    ...(options.quasarWs === undefined
      ? {}
      : { quasarWsFactory: options.quasarWs.factory }),
    ...(options.quasarDiscover === undefined
      ? {}
      : { quasarDiscoverImpl: options.quasarDiscover }),
    ...(options.llmFetch === undefined
      ? {}
      : { llmFetchImpl: options.llmFetch }),
    ...(options.quasarDelay === undefined
      ? {}
      : { quasarDelayImpl: options.quasarDelay }),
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
      showGroups: false,
      quasarConfigured: false,
      quasarRealtime: true,
      glagolLocal: true,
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

  it("showGroups по умолчанию false и переключается настройкой", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    const defaultStatus = (await host.harness.behavior.callRpc(
      "getStatus",
    )) as { showGroups: boolean };
    expect(defaultStatus.showGroups).toBe(false);
    const defaultSnapshot = (await host.harness.behavior.callRpc(
      "getSnapshot",
      {},
    )) as { showGroups: boolean };
    expect(defaultSnapshot.showGroups).toBe(false);

    await host.harness.behavior.setSettings({ showGroups: true });

    const onStatus = (await host.harness.behavior.callRpc("getStatus")) as {
      showGroups: boolean;
    };
    expect(onStatus.showGroups).toBe(true);
    const onSnapshot = (await host.harness.behavior.callRpc(
      "getSnapshot",
      {},
    )) as { showGroups: boolean };
    expect(onSnapshot.showGroups).toBe(true);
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

  it("успешный deviceAction сразу переводит устройство из offline в online", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN },
      kv: {
        "online-states": {
          "dev-1": { state: "offline", checkedAt: Date.now() },
        },
      },
    });

    const before = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      snapshot: SmartHomeSnapshot;
    };
    expect(before.snapshot.devices[0]?.connectionState).toBe("offline");

    const action = (await host.harness.behavior.callRpc("deviceAction", {
      deviceId: "dev-1",
      actions: [{ kind: "on_off", on: true }],
    })) as { ok: boolean };
    expect(action.ok).toBe(true);

    const after = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      snapshot: SmartHomeSnapshot;
    };
    expect(after.snapshot.devices[0]?.connectionState).toBe("online");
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

describe("Quasar-слой", () => {
  it("без cookie не делает ни одного запроса Quasar", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({ quasarFetch: quasar });

    const stations = await host.harness.behavior.callRpc("getStations");
    expect(stations).toEqual({
      quasarConfigured: false,
      realtimeConnected: false,
      stations: [],
      notify: {
        stationId: "",
        onIdle: false,
        onFailed: false,
        onInteraction: false,
        scope: "selected",
        replyMode: "summary",
        llmBaseUrl: "",
        llmModel: "",
        llmConfigured: false,
      },
      error: null,
    });

    const heartbeat = await host.harness.behavior.callRpc("panelHeartbeat");
    expect(heartbeat).toEqual({
      quasarConfigured: false,
      realtimeConnected: false,
      localStations: 0,
    });
    expect(quasar.calls).toHaveLength(0);
  });

  it("getStatus отражает Quasar-настройки", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
    });
    const status = (await host.harness.behavior.callRpc("getStatus")) as {
      quasarConfigured: boolean;
      quasarRealtime: boolean;
      glagolLocal: boolean;
    };
    expect(status.quasarConfigured).toBe(true);
    expect(status.quasarRealtime).toBe(true);
    expect(status.glagolLocal).toBe(true);

    const snapshot = (await host.harness.behavior.callRpc("getSnapshot", {})) as {
      snapshot: { features: Record<string, boolean> };
    };
    expect(snapshot.snapshot.features).toMatchObject({
      stationTts: true,
      stationCommands: true,
      realtimePush: true,
    });
  });

  it("quasarTestConnection считает Станции и локальные устройства", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
      quasarDiscover: async () => discoveredStations(),
    });
    const result = await host.harness.behavior.callRpc("quasarTestConnection");
    expect(result).toEqual({ ok: true, speakerCount: 1, localCount: 1 });
  });

  it("getStations отдаёт Станции и уведомления", async () => {
    const quasar = mockQuasarFetch();
    const ws = fakeWsFactory();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
      quasarWs: ws,
      quasarDiscover: async () => [],
    });
    const result = (await host.harness.behavior.callRpc("getStations")) as {
      quasarConfigured: boolean;
      stations: {
        id: string;
        quasarId: string;
        mode: string;
        player: { playing: boolean; title: string | null };
      }[];
      notify: { stationId: string };
    };
    expect(result.quasarConfigured).toBe(true);
    expect(result.stations).toHaveLength(1);
    expect(result.stations[0]).toMatchObject({
      id: "iot-station-1",
      quasarId: "q1",
      mode: "cloud",
    });
    expect(result.stations[0]?.player.playing).toBe(false);
    expect(result.notify.stationId).toBe("");
  });

  it("stationSay и stationCommand обновляют сценарий Станции", async () => {
    const quasar = mockQuasarFetch();
    const ws = fakeWsFactory();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
      quasarWs: ws,
      quasarDiscover: async () => [],
    });

    const say = (await host.harness.behavior.callRpc("stationSay", {
      deviceId: "iot-station-1",
      text: "Привет",
    })) as { ok: boolean };
    expect(say.ok).toBe(true);

    const command = (await host.harness.behavior.callRpc("stationCommand", {
      deviceId: "iot-station-1",
      text: "включи свет",
    })) as { ok: boolean };
    expect(command.ok).toBe(true);

    const puts = quasar.calls.filter((call) => call.init?.method === "PUT");
    const states = puts.map((call) => {
      const body = JSON.parse(String(call.init?.body)) as {
        steps: {
          parameters: {
            items: {
              value: {
                capabilities: { state: { instance: string; value: unknown } }[];
              };
            }[];
          };
        }[];
      };
      return body.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state;
    });
    expect(states).toEqual([
      { instance: "tts", value: { text: "Привет" } },
      { instance: "text_action", value: "включи свет" },
    ]);
    const everything = JSON.stringify([
      say,
      command,
      host.harness.inspection.logEntries,
    ]);
    expect(everything).not.toContain("session-secret-123");
  });

  it("stationPlayer уходит в облако без локального подключения", async () => {
    const quasar = mockQuasarFetch();
    const ws = fakeWsFactory();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
      quasarWs: ws,
      quasarDiscover: async () => [],
    });

    const result = (await host.harness.behavior.callRpc("stationPlayer", {
      deviceId: "iot-station-1",
      action: "play",
    })) as { ok: boolean };
    expect(result.ok).toBe(true);
    const puts = quasar.calls.filter((call) => call.init?.method === "PUT");
    const body = JSON.parse(String(puts.at(-1)?.init?.body)) as {
      steps: {
        parameters: {
          items: {
            value: { capabilities: { state: { value: unknown } }[] };
          }[];
        };
      }[];
    };
    expect(
      body.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state.value,
    ).toBe("продолжи");
  });

  it("panelHeartbeat запускает realtime и Glagol, станции по quasarId, dispose их закрывает", async () => {
    const quasar = mockQuasarFetch();
    const ws = fakeWsFactory();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
      quasarWs: ws,
      quasarDiscover: async () => discoveredStations(),
    });

    const heartbeat = (await host.harness.behavior.callRpc(
      "panelHeartbeat",
    )) as {
      quasarConfigured: boolean;
      realtimeConnected: boolean;
      localStations: number;
    };
    expect(heartbeat.quasarConfigured).toBe(true);
    await waitUntil(
      () =>
        ws.sockets.some((socket) => socket.url === QUASAR_UPDATES_URL) &&
        ws.sockets.some((socket) => socket.url === "wss://192.168.1.10:8443"),
    );

    const stations = (await host.harness.behavior.callRpc("getStations")) as {
      stations: { quasarId: string; mode: string }[];
      realtimeConnected: boolean;
    };
    expect(stations.stations[0]?.mode).toBe("local");
    expect(stations.realtimeConnected).toBe(true);

    const glagolSocket = ws.sockets.find(
      (socket) => socket.url === "wss://192.168.1.10:8443",
    );

    const command = (await host.harness.behavior.callRpc("stationCommand", {
      deviceId: "iot-station-1",
      text: "включи свет",
    })) as { ok: boolean };
    expect(command.ok).toBe(true);
    const commandFrame = JSON.parse(glagolSocket?.sent.at(-1) ?? "{}") as {
      payload?: { command?: string; text?: string };
    };
    expect(commandFrame.payload).toMatchObject({
      command: "sendText",
      text: "включи свет",
    });

    const player = (await host.harness.behavior.callRpc("stationPlayer", {
      deviceId: "iot-station-1",
      action: "pause",
    })) as { ok: boolean };
    expect(player.ok).toBe(true);
    const sent = JSON.parse(glagolSocket?.sent.at(-1) ?? "{}") as {
      payload?: { command?: string };
    };
    expect(sent.payload?.command).toBe("stop");

    await host.harness.lifecycle.dispose();
    expect(ws.sockets.every((socket) => socket.closed)).toBe(true);
  });

  it("голосовые уведомления озвучивают события и соблюдают cooldown", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyOnThreadFailed: true,
        notifyOnInteraction: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-1", title: "**Проверка**" }),
      lastAssistantText: null,
    });

    const texts = (): unknown[] =>
      quasar.calls
        .filter((call) => call.init?.method === "PUT")
        .map((call) => {
          const body = JSON.parse(String(call.init?.body)) as {
            steps: {
              parameters: {
                items: {
                  value: {
                    capabilities: {
                      state: { instance: string; value: { text: string } };
                    }[];
                  };
                }[];
              };
            }[];
          };
          return body.steps[0]?.parameters.items[0]?.value.capabilities[0]
            ?.state.value.text;
        });
    expect(texts()).toEqual(["Тред Проверка завершён"]);

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-1", title: "Проверка" }),
      lastAssistantText: null,
    });
    expect(texts()).toHaveLength(1);

    await host.harness.behavior.emitThreadEvent("thread.failed", {
      thread: makeThreadResponse({ id: "thr-2", title: "Сломалось" }),
      error: "boom",
    });
    expect(texts().at(-1)).toBe("Ошибка в треде Сломалось");

    await host.harness.behavior.emitThreadEvent("interaction.pending", {
      thread: makeThreadResponse({ id: "thr-3", title: "Вопрос" }),
      interaction: {} as never,
    });
    expect(texts().at(-1)).toBe("Тред Вопрос ждёт вашего ответа");

    const everything = JSON.stringify([
      host.harness.inspection.logEntries,
      host.harness.inspection.realtimeSignals,
    ]);
    expect(everything).not.toContain("session-secret-123");
  });

  it("не озвучивает выключенные события и санитизирует ошибки", async () => {
    const quasar = mockQuasarFetch({ failWrites: true });
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: false,
        notifyOnThreadFailed: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-off", title: "Тишина" }),
      lastAssistantText: null,
    });
    expect(
      quasar.calls.filter((call) => call.init?.method !== "GET"),
    ).toHaveLength(0);

    await host.harness.behavior.emitThreadEvent("thread.failed", {
      thread: makeThreadResponse({ id: "thr-fail", title: "Ошибка" }),
      error: "boom",
    });
    const logs = JSON.stringify(host.harness.inspection.logEntries);
    expect(logs).toContain("Сессия Quasar истекла");
    expect(logs).not.toContain("session-secret-123");
  });

  it("setNotifySettings сохраняет настройки", async () => {
    const quasar = mockQuasarFetch();
    const ws = fakeWsFactory();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
      quasarWs: ws,
      quasarDiscover: async () => [],
    });

    const result = await host.harness.behavior.callRpc("setNotifySettings", {
      stationId: "iot-station-1",
      onIdle: true,
      onFailed: false,
      onInteraction: true,
    });
    expect(result).toEqual({
      ok: true,
      notify: {
        stationId: "iot-station-1",
        onIdle: true,
        onFailed: false,
        onInteraction: true,
        scope: "selected",
        replyMode: "summary",
        llmBaseUrl: "",
        llmModel: "",
        llmConfigured: false,
      },
    });

    const stations = (await host.harness.behavior.callRpc("getStations")) as {
      notify: unknown;
    };
    expect(stations.notify).toEqual({
      stationId: "iot-station-1",
      onIdle: true,
      onFailed: false,
      onInteraction: true,
      scope: "selected",
      replyMode: "summary",
      llmBaseUrl: "",
      llmModel: "",
      llmConfigured: false,
    });
  });
});

describe("голосовые уведомления тредов", () => {
  interface TtsCall {
    deviceId: string;
    text: string;
  }

  function ttsCalls(calls: RecordedCall[]): TtsCall[] {
    return calls
      .filter((call) => call.init?.method === "PUT")
      .map((call) => {
        const body = JSON.parse(String(call.init?.body)) as {
          steps: {
            parameters: {
              items: {
                value: {
                  id: string;
                  capabilities: { state: { value: { text?: string } } }[];
                };
              }[];
            };
          }[];
        };
        const value = body.steps[0]?.parameters.items[0]?.value;
        return {
          deviceId: value?.id ?? "",
          text: value?.capabilities[0]?.state.value.text ?? "",
        };
      });
  }

  const twoStations = {
    status: "ok",
    updates_url: QUASAR_UPDATES_URL,
    devices: [
      {
        id: "iot-station-1",
        name: "Станция 1",
        state: "online",
        room: { id: "room" },
        household_id: "hh",
        quasar_info: { device_id: "q1", platform: "yandexstation" },
      },
      {
        id: "iot-station-2",
        name: "Станция 2",
        state: "online",
        room: { id: "room" },
        household_id: "hh",
        quasar_info: { device_id: "q2", platform: "yandexstation" },
      },
    ],
  };

  it("в режиме selected невыбранный тред молчит, а выбранный озвучивает ответ даже без глобальных чекбоксов", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-selected", title: "Работа" }),
      lastAssistantText: "## Отчёт\nВсё готово.",
    });
    expect(ttsCalls(quasar.calls)).toEqual([]);

    const enabled = (await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-selected",
      enabled: true,
    })) as { ok: boolean; enabled: boolean; stationId: string | null };
    expect(enabled).toMatchObject({
      ok: true,
      enabled: true,
      stationId: "iot-station-1",
    });

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-selected", title: "Работа" }),
      lastAssistantText: "## Отчёт\nВсё готово.",
    });
    expect(ttsCalls(quasar.calls)).toEqual([
      { deviceId: "iot-station-1", text: "Отчёт. Всё готово." },
    ]);

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-selected", title: "Работа" }),
      lastAssistantText: "Повтор внутри cooldown.",
    });
    expect(ttsCalls(quasar.calls)).toHaveLength(1);
  });

  it("озвучивает ответ на Станцию, выбранную для конкретного треда", async () => {
    const quasar = mockQuasarFetch({ devices: twoStations });
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: quasar,
    });

    const result = (await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-station",
      enabled: true,
      stationId: "iot-station-2",
    })) as { ok: boolean; stationId: string | null };
    expect(result.ok).toBe(true);
    expect(result.stationId).toBe("iot-station-2");

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-station", title: "Кухня" }),
      lastAssistantText: "Свет включён.",
    });

    expect(ttsCalls(quasar.calls)).toEqual([
      { deviceId: "iot-station-2", text: "Свет включён." },
    ]);
  });

  it("не включает озвучку треда без выбранной Станции и ничего не сохраняет", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
    });

    const result = (await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-no-station",
      enabled: true,
    })) as { ok: boolean; error?: string; enabled: boolean };
    expect(result.ok).toBe(false);
    expect(result.enabled).toBe(false);
    expect(result.error).toContain("Станция не выбрана");
    expect(await host.bb.storage.kv.get(THREAD_NOTIFY_KEY)).toBeUndefined();
  });

  it("в режиме all выключение мьютит только конкретный тред", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-muted",
      enabled: false,
    });

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-muted", title: "Тихий" }),
      lastAssistantText: "Не озвучивать.",
    });
    expect(ttsCalls(quasar.calls)).toEqual([]);

    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-loud", title: "Громкий" }),
      lastAssistantText: null,
    });
    expect(ttsCalls(quasar.calls)).toEqual([
      { deviceId: "iot-station-1", text: "Тред Громкий завершён" },
    ]);
  });

  it("в режиме status игнорирует текст ответа", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyReplyMode: "status",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-status",
      enabled: true,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-status", title: "Статус" }),
      lastAssistantText: "Длинный ответ, который не нужно читать вслух.",
    });

    expect(ttsCalls(quasar.calls)).toEqual([
      { deviceId: "iot-station-1", text: "Тред Статус завершён" },
    ]);
  });

  it("в режиме summary шлёт фразу не длиннее 100 символов", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyReplyMode: "summary",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-long",
      enabled: true,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-long", title: "Долгая работа" }),
      lastAssistantText: "Очень длинный ответ ассистента. ".repeat(20),
    });

    const calls = ttsCalls(quasar.calls);
    expect(calls).toHaveLength(1);
    for (const call of calls) {
      expect(call.deviceId).toBe("iot-station-1");
      expect(call.text.length).toBeGreaterThan(0);
      expect(call.text.length).toBeLessThanOrEqual(100);
    }
  });

  it("в режиме chunks шлёт 2–3 фразы по 100 символов", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyReplyMode: "chunks",
      },
      quasarFetch: quasar,
      quasarDelay: async () => {},
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-chunks",
      enabled: true,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-chunks", title: "Чанки" }),
      lastAssistantText: [
        "Первое предложение про свет в кухне и коридоре.",
        "Второе предложение про розетки и телевизор.",
        "Третье предложение про сценарии утром.",
      ].join(" "),
    });

    const calls = ttsCalls(quasar.calls);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBeLessThanOrEqual(3);
    for (const call of calls) {
      expect(call.text.length).toBeLessThanOrEqual(100);
    }
  });

  it("в режиме llm озвучивает выжимку через llmFetchImpl", async () => {
    const quasar = mockQuasarFetch();
    const llmCalls: unknown[] = [];
    const llmFetch = (async (url: string, init?: RequestInit) => {
      llmCalls.push({ url, init });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Свет включён, розетки работают" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyReplyMode: "llm",
        notifyLlmBaseUrl: "https://llm.example.com/v1",
        notifyLlmModel: "model-1",
        notifyLlmApiKey: "llm-secret-key",
      },
      quasarFetch: quasar,
      llmFetch,
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-llm",
      enabled: true,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-llm", title: "Выжимка" }),
      lastAssistantText: "Очень длинный ответ ассистента про свет. ".repeat(10),
    });

    expect(llmCalls).toHaveLength(1);
    expect((llmCalls[0] as { url: string }).url).toBe(
      "https://llm.example.com/v1/chat/completions",
    );
    expect(ttsCalls(quasar.calls)).toEqual([
      {
        deviceId: "iot-station-1",
        text: "Свет включён, розетки работают.",
      },
    ]);

    const exposed = JSON.stringify([
      await host.harness.behavior.callRpc("getStations"),
      await host.harness.behavior.callRpc("getThreadNotifyStates", {
        threadIds: ["thr-llm"],
      }),
      host.harness.inspection.logEntries,
    ]);
    expect(exposed).not.toContain("llm-secret-key");
    expect(exposed).toContain("llmConfigured");
  });

  it("в режиме llm при падении LLM мягко откатывается на summary", async () => {
    const quasar = mockQuasarFetch();
    const llmFetch = (async () =>
      new Response("boom", { status: 500 })) as unknown as typeof fetch;

    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyReplyMode: "llm",
        notifyLlmBaseUrl: "https://llm.example.com/v1",
        notifyLlmModel: "model-1",
      },
      quasarFetch: quasar,
      llmFetch,
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-llm-fail",
      enabled: true,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-llm-fail", title: "Фолбэк" }),
      lastAssistantText: "Очень длинный ответ ассистента про свет. ".repeat(10),
    });

    const calls = ttsCalls(quasar.calls);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text.length).toBeGreaterThan(0);
    expect(calls[0]?.text.length).toBeLessThanOrEqual(100);
  });

  it("thread.deleted удаляет подписку треда из KV", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: quasar,
    });

    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-delete",
      enabled: true,
    });
    expect(await host.bb.storage.kv.get(THREAD_NOTIFY_KEY)).toEqual({
      "thr-delete": { enabled: true },
    });

    await host.harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr-delete" }),
    });

    expect(await host.bb.storage.kv.get(THREAD_NOTIFY_KEY)).toEqual({});
    expect(host.harness.inspection.realtimeSignals).toContainEqual({
      channel: "state-changed",
      payload: { reason: "thread-notify" },
    });
  });

  it("getThreadNotifyStates отдаёт конфигурацию, Станции и состояния тредов", async () => {
    const withoutQuasar = await load({ settings: { oauthToken: TOKEN } });
    expect(
      await withoutQuasar.host.harness.behavior.callRpc("getThreadNotifyStates", {
        threadIds: ["thr-a"],
      }),
    ).toEqual({
      quasarConfigured: false,
      notify: {
        stationId: "",
        onIdle: false,
        onFailed: false,
        onInteraction: false,
        scope: "selected",
        replyMode: "summary",
        llmBaseUrl: "",
        llmModel: "",
        llmConfigured: false,
      },
      stations: [],
      states: { "thr-a": { enabled: false, stationId: null } },
    });

    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: quasar,
    });
    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-b",
      enabled: true,
    });

    const result = (await host.harness.behavior.callRpc(
      "getThreadNotifyStates",
      { threadIds: ["thr-a", "thr-b"] },
    )) as {
      quasarConfigured: boolean;
      stations: { id: string; name: string; roomName: string | null; online: boolean }[];
      states: Record<string, { enabled: boolean; stationId: string | null }>;
    };
    expect(result.quasarConfigured).toBe(true);
    expect(result.stations).toEqual([
      {
        id: "iot-station-1",
        name: "Станция",
        roomName: null,
        online: true,
      },
    ]);
    expect(result.states).toEqual({
      "thr-a": { enabled: false, stationId: "iot-station-1" },
      "thr-b": { enabled: true, stationId: "iot-station-1" },
    });
  });

  it("speakMessage очищает markdown и озвучивает на целевой Станции", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: quasar,
    });

    const result = (await host.harness.behavior.callRpc("speakMessage", {
      text: "## Привет\nВсем **мир**",
    })) as { ok: boolean; spokenText?: string };
    expect(result.ok).toBe(true);
    expect(result.spokenText).toBe("Привет. Всем мир.");
    expect(ttsCalls(quasar.calls)).toEqual([
      { deviceId: "iot-station-1", text: "Привет. Всем мир." },
    ]);
  });

  it("speakMessage возвращает ошибку без Станции и для текста из одного кода", async () => {
    const quasar = mockQuasarFetch();
    const noStation = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      quasarFetch: quasar,
    });

    const noStationResult = (await noStation.host.harness.behavior.callRpc(
      "speakMessage",
      { text: "Привет" },
    )) as { ok: boolean; error?: string };
    expect(noStationResult.ok).toBe(false);
    expect(noStationResult.error).toContain("Станция не выбрана");

    const withStation = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: mockQuasarFetch(),
    });
    const codeOnly = (await withStation.host.harness.behavior.callRpc(
      "speakMessage",
      { text: "```ts\nconst value = 1;\n```" },
    )) as { ok: boolean; error?: string };
    expect(codeOnly.ok).toBe(false);
    expect(codeOnly.error).toContain("нет текста");
  });
});

describe("CLI bb alice-smart-home", () => {
  function quasarStubs() {
    return {
      quasarFetch: mockQuasarFetch(),
      quasarWs: fakeWsFactory(),
      quasarDiscover: async () => [],
    };
  }

  function ttsTexts(calls: RecordedCall[]): string[] {
    return calls
      .filter((call) => call.init?.method === "PUT")
      .map((call) => {
        const body = JSON.parse(String(call.init?.body)) as {
          steps: {
            parameters: {
              items: {
                value: {
                  capabilities: {
                    state: { value: { text?: string } | string };
                  }[];
                };
              }[];
            };
          }[];
        };
        const value =
          body.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state
            .value;
        return typeof value === "string" ? value : (value?.text ?? "");
      });
  }

  it("stations --json отдаёт список Станций", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      ...quasarStubs(),
      quasarFetch: quasar,
    });

    const result = await host.harness.behavior.runCli(["stations", "--json"]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([
      {
        id: "iot-station-1",
        name: "Станция",
        roomName: null,
        online: true,
        mode: "cloud",
      },
    ]);
    expect(result.stderr).toBe("");
  });

  it("stations подтягивает комнату из снимка и показывает её в выводе", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      ...quasarStubs(),
      quasarFetch: quasar,
    });

    await host.harness.behavior.callRpc("getSnapshot", { force: true });

    const stations = (await host.harness.behavior.callRpc("getStations")) as {
      stations: { id: string; roomName: string | null; householdName: string | null }[];
    };
    expect(stations.stations[0]).toMatchObject({
      id: "iot-station-1",
      roomName: "Кухня",
      householdName: "Дом",
    });

    const text = await host.harness.behavior.runCli(["stations"]);
    expect(text.exitCode).toBe(0);
    expect(text.stdout).toBe("iot-station-1\tСтанция (Кухня)\tonline\tcloud");

    const json = await host.harness.behavior.runCli(["stations", "--json"]);
    expect(JSON.parse(json.stdout)).toEqual([
      {
        id: "iot-station-1",
        name: "Станция",
        roomName: "Кухня",
        online: true,
        mode: "cloud",
      },
    ]);
  });

  it("stations без cookie подсказывает настроить плагин", async () => {
    const { host } = await load();
    const result = await host.harness.behavior.runCli(["stations"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Cookie Яндекса");
  });

  it("say озвучивает текст на указанной Станции", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      ...quasarStubs(),
      quasarFetch: quasar,
    });

    const result = await host.harness.behavior.runCli([
      "say",
      "Привет",
      "мир",
      "--station",
      "iot-station-1",
    ]);
    expect(result.exitCode).toBe(0);
    expect(ttsTexts(quasar.calls)).toEqual(["Привет мир"]);
  });

  it("say и cmd падают без Станции и подсказывают --station", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: { oauthToken: TOKEN, quasarCookie: QUASAR_COOKIE },
      ...quasarStubs(),
      quasarFetch: quasar,
    });

    const say = await host.harness.behavior.runCli(["say", "Привет"]);
    expect(say.exitCode).toBe(1);
    expect(say.stderr).toContain("--station");

    const cmd = await host.harness.behavior.runCli(["cmd", "включи свет"]);
    expect(cmd.exitCode).toBe(1);
    expect(cmd.stderr).toContain("--station");
    expect(
      quasar.calls.filter((call) => call.init?.method !== "GET"),
    ).toHaveLength(0);
  });

  it("say и cmd используют notifyStationId из настроек", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      ...quasarStubs(),
      quasarFetch: quasar,
    });

    const say = await host.harness.behavior.runCli(["say", "Проверка"]);
    expect(say.exitCode).toBe(0);
    const cmd = await host.harness.behavior.runCli(["cmd", "включи свет"]);
    expect(cmd.exitCode).toBe(0);
    expect(ttsTexts(quasar.calls)).toEqual([
      "Проверка",
      "включи свет",
    ]);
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
        /^@\/lib\/portal-scope$/u,
        /^sonner$/u,
        /^clsx$/u,
        /^tailwind-merge$/u,
        /^class-variance-authority$/u,
        /^@radix-ui\/react-(?:slot|checkbox|dialog|popover)$/u,
        /^@testing-library\/react$/u,
        /^vitest(?:\/config)?$/u,
        /^ws$/u,
      ],
    });
    expect(scan.violations).toEqual([]);
    expect(scan.privateDependencies).toEqual([]);
  });
});

function dialogPayload(options: {
  command?: string;
  original?: string;
  isNew?: boolean;
  userId?: string | null;
  skillId?: string;
} = {}): Record<string, unknown> {
  const command = options.command ?? "";
  const session: Record<string, unknown> = {
    new: options.isNew ?? false,
    session_id: "session-1",
    skill_id: options.skillId ?? "skill-1",
  };
  if (options.userId !== null) {
    session.user = { user_id: options.userId ?? "yandex-user-1" };
  }
  return {
    version: "1.0",
    session,
    request: {
      command,
      original_utterance: options.original ?? command,
      type: "SimpleUtterance",
    },
  };
}

async function sendDialog(
  host: FakePluginHost,
  body: Record<string, unknown>,
): Promise<{
  text: string;
  endSession: boolean;
}> {
  const response = await host.harness.behavior.fetchHttp("POST", "alice-dialog", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = (await response.json()) as {
    response: { text: string; end_session: boolean };
    version: string;
  };
  return { text: parsed.response.text, endSession: parsed.response.end_session };
}

describe("webhook Яндекс Диалогов", () => {
  it("отвечает pong на ping без вызовов bb.sdk", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    const reply = await sendDialog(host, dialogPayload({ command: "ping" }));
    expect(reply).toEqual({ text: "pong", endSession: true });
    expect(host.harness.inspection.sdk.calls).toHaveLength(0);
  });

  it("отклоняет запрос при отключённом приёме команд", async () => {
    const { host } = await load({
      settings: { oauthToken: TOKEN, dialogEnabled: false },
    });
    const reply = await sendDialog(host, dialogPayload({ command: "привет" }));
    expect(reply.text).toBe("Приём голосовых команд отключён в настройках БиБи.");
    expect(reply.endSession).toBe(true);
    expect(host.harness.inspection.sdk.calls).toHaveLength(0);
  });

  it("отклоняет чужой skill_id и чужой user_id", async () => {
    const wrongSkill = await load({
      settings: { oauthToken: TOKEN, dialogSkillId: "allowed-skill" },
    });
    expect(
      (
        await sendDialog(
          wrongSkill.host,
          dialogPayload({ command: "привет", skillId: "other-skill" }),
        )
      ).text,
    ).toBe("Этот навык не разрешён в настройках БиБи.");
    expect(wrongSkill.host.harness.inspection.sdk.callsTo("threads.send")).toEqual(
      [],
    );

    const wrongUser = await load({
      settings: { oauthToken: TOKEN, dialogAllowedUserId: "someone-else" },
    });
    expect(
      (
        await sendDialog(
          wrongUser.host,
          dialogPayload({ command: "привет", userId: "yandex-user-1" }),
        )
      ).text,
    ).toBe("Доступ запрещён для этого аккаунта Яндекса.");
    expect(wrongUser.host.harness.inspection.sdk.callsTo("threads.send")).toEqual([]);
  });

  it("здоровается названием последнего озвученного треда", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-dialog", title: "Вечер" }),
      lastAssistantText: null,
    });

    const reply = await sendDialog(host, dialogPayload({ isNew: true }));
    expect(reply).toEqual({
      text: "Активный тред: Вечер. Диктуй команду.",
      endSession: false,
    });

    expect(
      (await sendDialog(host, dialogPayload({ command: "какой тред" }))).text,
    ).toBe("Активный тред: Вечер.");
    expect(
      (await sendDialog(host, dialogPayload({ command: "повтори" }))).text,
    ).toBe("Тред Вечер завершён");
  });

  it("останавливает активный тред по команде «стоп»", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
      sdk: { threads: { stop: () => ({ ok: true, status: "stopping" }) } },
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-stop", title: "Работа" }),
      lastAssistantText: null,
    });

    const reply = await sendDialog(host, dialogPayload({ command: "стоп" }));
    expect(reply.text).toBe("Остановила тред Работа.");
    expect(host.harness.inspection.sdk.callsTo("threads.stop")).toEqual([
      [{ threadId: "thr-stop" }],
    ]);
  });

  it("отправляет фразу в тред и закрывает разовую сессию", async () => {
    const quasar = mockQuasarFetch();
    const send = (): { ok: boolean } => ({ ok: true });
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
      sdk: {
        threads: {
          send,
          interactions: { list: () => [] },
        },
      },
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-send", title: "Тесты" }),
      lastAssistantText: null,
    });

    const once = await sendDialog(
      host,
      dialogPayload({ command: "да, продолжай и сделай тесты", isNew: true }),
    );
    expect(once).toEqual({ text: "Отправила в тред Тесты.", endSession: true });
    expect(host.harness.inspection.sdk.callsTo("threads.send")).toEqual([
      [
        {
          threadId: "thr-send",
          input: [
            { type: "text", text: "да, продолжай и сделай тесты", mentions: [] },
          ],
          mode: "queue-if-active",
        },
      ],
    ]);

    const open = await sendDialog(
      host,
      dialogPayload({ command: "и ещё тесты", isNew: false }),
    );
    expect(open.endSession).toBe(false);
    expect(host.harness.inspection.sdk.callsTo("threads.send")).toHaveLength(2);
  });

  it("резолвит pending approval по «да» и «нет»", async () => {
    const quasar = mockQuasarFetch();
    const resolve = (): { status: string } => ({ status: "resolved" });
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
      sdk: {
        threads: {
          send: () => ({ ok: true }),
          interactions: {
            list: () => [
              {
                id: "int-1",
                status: "pending",
                payload: { kind: "approval", availableDecisions: ["allow_once"] },
              },
            ],
            resolve,
          },
        },
      },
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-approve", title: "Разрешение" }),
      lastAssistantText: null,
    });

    expect((await sendDialog(host, dialogPayload({ command: "да" }))).text).toBe(
      "Подтвердила запрос в треде.",
    );
    expect((await sendDialog(host, dialogPayload({ command: "нет" }))).text).toBe(
      "Отклонила запрос в треде.",
    );
    expect(host.harness.inspection.sdk.callsTo("threads.interactions.resolve")).toEqual([
      [
        {
          threadId: "thr-approve",
          interactionId: "int-1",
          resolution: { decision: "allow_once", grantedPermissions: null },
        },
      ],
      [
        {
          threadId: "thr-approve",
          interactionId: "int-1",
          resolution: { decision: "deny" },
        },
      ],
    ]);
    expect(host.harness.inspection.sdk.callsTo("threads.send")).toEqual([]);
  });

  it("очищает активный тред при его удалении", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-gone", title: "Пропащий" }),
      lastAssistantText: null,
    });
    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        lastThreadId: string | null;
      },
    ).toHaveProperty("lastThreadId", "thr-gone");

    await host.harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr-gone" }),
    });

    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        lastThreadId: string | null;
        lastThreadTitle: string | null;
      },
    ).toMatchObject({ lastThreadId: null, lastThreadTitle: null });
    expect(
      (await sendDialog(host, dialogPayload({ command: "статус" }))).text,
    ).toBe("Активный тред не выбран. Включи Алису на нужном треде в БиБи.");
  });

  it("запоминает последний user_id Яндекса", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        lastSeenUserId: string | null;
      },
    ).toHaveProperty("lastSeenUserId", null);

    await sendDialog(host, dialogPayload({ command: "статус", userId: "yandex-user-7" }));

    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        lastSeenUserId: string | null;
      },
    ).toHaveProperty("lastSeenUserId", "yandex-user-7");
  });

  it("перечисляет и переключает треды с включённой Алисой", async () => {
    const quasar = mockQuasarFetch();
    const send = (): { ok: boolean } => ({ ok: true });
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
      },
      quasarFetch: quasar,
      sdk: {
        threads: {
          send,
          interactions: { list: () => [] },
          get: ({ threadId }: { threadId: string }) =>
            makeThreadResponse({ id: threadId }),
        },
      },
    });
    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-2",
      enabled: true,
    });
    await host.harness.behavior.callRpc("setThreadNotify", {
      threadId: "thr-1",
      enabled: true,
    });

    const listed = await sendDialog(
      host,
      dialogPayload({ command: "список тредов" }),
    );
    expect(listed.endSession).toBe(false);
    expect(listed.text).toContain("1 — thr-1 (активный)");
    expect(listed.text).toContain("2 — thr-2");
    expect(listed.text).toContain("переключи на второй");

    const switched = await sendDialog(
      host,
      dialogPayload({ command: "переключи на второй" }),
    );
    expect(switched).toEqual({
      text: "Переключила на тред thr-2.",
      endSession: false,
    });
    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        lastThreadId: string | null;
      },
    ).toHaveProperty("lastThreadId", "thr-2");

    await sendDialog(host, dialogPayload({ command: "сделай тесты" }));
    const sent = host.harness.inspection.sdk.callsTo("threads.send");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[0]).toMatchObject({ threadId: "thr-2" });
  });

  it("переключает тред по названию и повторяет его последний ответ", async () => {
    const quasar = mockQuasarFetch();
    const { host } = await load({
      settings: {
        oauthToken: TOKEN,
        quasarCookie: QUASAR_COOKIE,
        notifyStationId: "iot-station-1",
        notifyOnThreadIdle: true,
        notifyScope: "all",
      },
      quasarFetch: quasar,
      sdk: {
        threads: {
          send: () => ({ ok: true }),
          interactions: { list: () => [] },
          get: ({ threadId }: { threadId: string }) =>
            makeThreadResponse({ id: threadId }),
        },
      },
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-back", title: "Бэкенд" }),
      lastAssistantText: "Готово по бэкенду.",
    });
    await host.harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr-front", title: "Фронтенд" }),
      lastAssistantText: "Готово по фронтенду.",
    });

    const switched = await sendDialog(
      host,
      dialogPayload({ command: "переключи на фронтенд" }),
    );
    expect(switched).toEqual({
      text: "Переключила на тред Фронтенд.",
      endSession: false,
    });
    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        lastThreadId: string | null;
      },
    ).toHaveProperty("lastThreadId", "thr-front");

    const repeat = await sendDialog(host, dialogPayload({ command: "повтори" }));
    expect(repeat.text).toBe("Готово по фронтенду.");
  });

  it("сохраняет настройки webhook и сообщает путь маршрута", async () => {
    const { host } = await load({ settings: { oauthToken: TOKEN } });
    const saved = (await host.harness.behavior.callRpc("setDialogSettings", {
      enabled: false,
      allowedUserId: "yandex-user-9",
      skillId: "skill-9",
    })) as { ok: boolean; dialog: { webhookPath: string } };
    expect(saved.ok).toBe(true);
    expect(saved.dialog.webhookPath).toBe(
      "/api/v1/plugins/alice-smart-home/http/alice-dialog",
    );
    expect(
      (await host.harness.behavior.callRpc("getDialogSettings")) as {
        enabled: boolean;
        allowedUserId: string;
        skillId: string;
      },
    ).toMatchObject({
      enabled: false,
      allowedUserId: "yandex-user-9",
      skillId: "skill-9",
    });
  });
});
