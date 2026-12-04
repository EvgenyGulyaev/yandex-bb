import { describe, expect, it } from "vitest";
import { QuasarSession, QuasarHttpError, parseCookieInput } from "../src/quasar/session";
import { QuasarCloudClient, encodeSpeakerTrigger } from "../src/quasar/cloud";
import { parseMdnsPacket } from "../src/quasar/mdns";
import { GlagolManager } from "../src/quasar/glagol";
import { QuasarRealtimeClient } from "../src/quasar/realtime";
import type { StationUpdate } from "../src/quasar/glagol";

const COOKIE = "Session_id=session-secret-123; L=lang-secret";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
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
    await sleep(5);
  }
}

describe("parseCookieInput", () => {
  it("разбирает строку cookie", () => {
    expect(parseCookieInput(COOKIE)).toEqual({
      cookieHeader: COOKIE,
      host: "passport.yandex.ru",
    });
  });

  it("разбирает JSON из Copy Cookies", () => {
    const json = JSON.stringify([
      { name: "Session_id", value: "secret", domain: ".yandex.ru" },
      { name: "L", value: "lang", domain: ".yandex.ru" },
    ]);
    expect(parseCookieInput(json)).toEqual({
      cookieHeader: "Session_id=secret; L=lang",
      host: "yandex.ru",
    });
  });

  it("падает без Session_id и не утекает значением", () => {
    const raw = "L=super-secret-value";
    expect(() => parseCookieInput(raw)).toThrow(/Session_id/u);
    try {
      parseCookieInput(raw);
    } catch (cause) {
      expect(String(cause)).not.toContain("super-secret-value");
    }
  });
});

describe("QuasarSession", () => {
  it("получает CSRF и повторяет POST после 403", async () => {
    const calls: Call[] = [];
    let csrfPageCalls = 0;
    let postCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (String(input) === "https://yandex.ru/iot") {
        csrfPageCalls += 1;
        return new Response(
          `<script>{"csrfToken2":"csrf-${csrfPageCalls}"}</script>`,
          { status: 200 },
        );
      }
      postCalls += 1;
      if (postCalls === 1) return new Response("{}", { status: 403 });
      return jsonResponse({ status: "ok" });
    }) as unknown as typeof fetch;

    const session = new QuasarSession({ rawCookie: COOKIE, fetchImpl });
    const result = await session.requestJson(
      "POST",
      "https://iot.quasar.yandex.ru/m/user/scenarios/scn-1/actions",
      {},
    );

    expect(result).toEqual({ status: "ok" });
    expect(csrfPageCalls).toBe(2);
    expect(postCalls).toBe(2);
    const csrfHeaders = calls
      .filter((call) => call.init?.method === "POST")
      .map(
        (call) =>
          (call.init?.headers as Record<string, string> | undefined)?.[
            "x-csrf-token"
          ],
      );
    expect(csrfHeaders).toEqual(["csrf-1", "csrf-2"]);
  });

  it("не отправляет Content-Type для POST без тела", async () => {
    const calls: Call[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (String(input) === "https://yandex.ru/iot") {
        return new Response(`{"csrfToken2":"csrf-test"}`, { status: 200 });
      }
      return jsonResponse({ status: "ok" });
    }) as unknown as typeof fetch;

    const session = new QuasarSession({ rawCookie: COOKIE, fetchImpl });
    await session.requestJson(
      "POST",
      "https://iot.quasar.yandex.ru/m/user/scenarios/scn-1/actions",
    );

    const post = calls.find((call) => call.init?.method === "POST");
    const headers = post?.init?.headers as Record<string, string> | undefined;
    expect(headers?.["Content-Type"]).toBeUndefined();
    expect(post?.init?.body).toBeUndefined();
  });

  it("проходит цепочку x-token → music_token → glagol token", async () => {
    const calls: Call[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      const url = String(input);
      if (url.includes("token_by_sessionid")) {
        return jsonResponse({ access_token: "x-token-secret" });
      }
      if (url === "https://oauth.mobile.yandex.net/1/token") {
        return jsonResponse({ access_token: "music-token-secret" });
      }
      if (url.includes("glagol/token")) {
        return jsonResponse({ token: "glagol-token-secret" });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const session = new QuasarSession({ rawCookie: COOKIE, fetchImpl });
    const token = await session.getGlagolToken("q1", "yandexstation");

    expect(token).toBe("glagol-token-secret");
    const byUrl = (part: string): Call | undefined =>
      calls.find((call) => call.url.includes(part));
    const xTokenCall = byUrl("token_by_sessionid");
    expect(xTokenCall?.init?.method).toBe("POST");
    expect(String(xTokenCall?.init?.body)).toContain("client_id=");
    expect(
      (xTokenCall?.init?.headers as Record<string, string>)["Ya-Client-Cookie"],
    ).toBe(COOKIE);
    const musicCall = byUrl("oauth.mobile.yandex.net");
    expect(String(musicCall?.init?.body)).toContain(
      "access_token=x-token-secret",
    );
    const glagolCall = byUrl("glagol/token");
    expect(
      (glagolCall?.init?.headers as Record<string, string>).Authorization,
    ).toBe("OAuth music-token-secret");
  });

  it("повторяет glagol/token после 403 с новым music token", async () => {
    let musicCalls = 0;
    let glagolCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("token_by_sessionid")) {
        return jsonResponse({ access_token: "x-token-secret" });
      }
      if (url === "https://oauth.mobile.yandex.net/1/token") {
        musicCalls += 1;
        return jsonResponse({ access_token: `music-${musicCalls}` });
      }
      if (url.includes("glagol/token")) {
        glagolCalls += 1;
        if (glagolCalls === 1) return new Response("{}", { status: 403 });
        return jsonResponse({ token: "fresh-glagol" });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const session = new QuasarSession({ rawCookie: COOKIE, fetchImpl });
    await expect(
      session.getGlagolToken("q1", "yandexstation"),
    ).resolves.toBe("fresh-glagol");
    expect(musicCalls).toBe(2);
    expect(glagolCalls).toBe(2);
  });

  it("санитизирует все секреты в тексте", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("token_by_sessionid")) {
        return jsonResponse({ access_token: "x-token-secret" });
      }
      if (url === "https://oauth.mobile.yandex.net/1/token") {
        return jsonResponse({ access_token: "music-token-secret" });
      }
      return jsonResponse({ token: "glagol-token-secret" });
    }) as unknown as typeof fetch;
    const session = new QuasarSession({ rawCookie: COOKIE, fetchImpl });
    await session.getGlagolToken("q1", "yandexstation");

    const sanitized = session.sanitize(
      `cookie=${COOKIE} x=x-token-secret music=music-token-secret ` +
        "Bearer abc.def OAuth ghi.jkl Session_id=session-secret-123",
    );
    expect(sanitized).not.toContain("session-secret-123");
    expect(sanitized).not.toContain("x-token-secret");
    expect(sanitized).not.toContain("music-token-secret");
    expect(sanitized).not.toContain("abc.def");
    expect(sanitized).not.toContain("ghi.jkl");
    expect(sanitized).toContain("***");
  });

  it("маскирует 401 понятной ошибкой", async () => {
    const fetchImpl = (async () =>
      new Response("{}", { status: 401 })) as unknown as typeof fetch;
    const session = new QuasarSession({ rawCookie: COOKIE, fetchImpl });
    await expect(
      session.requestJson("GET", "https://iot.quasar.yandex.ru/m/v3/user/devices"),
    ).rejects.toThrow(/Сессия Quasar истекла/u);
  });
});

function stubSession(
  handler: (
    method: string,
    url: string,
    body?: unknown,
  ) => Promise<unknown> | unknown,
): QuasarSession {
  return {
    cookieHeader: COOKIE,
    sanitize: (text: string) => text,
    requestJson: async (method: string, url: string, body?: unknown) =>
      handler(method, url, body),
  } as unknown as QuasarSession;
}

describe("QuasarCloudClient", () => {
  it("кодирует триггер только кириллицей", () => {
    expect(encodeSpeakerTrigger("0a1b-2")).toBe("окемыа");
    expect(encodeSpeakerTrigger("0123456789abcdef-")).toMatch(
      /^[оеаинтсрвлкмдпуяы]+$/u,
    );
  });

  it("выбирает Станции и updates URL", async () => {
    const client = new QuasarCloudClient({
      session: stubSession(async (method, url) => {
        if (url === "https://quasar.yandex.ru/devices_online_stats") {
          return { status: "ok", items: [] };
        }
        expect(method).toBe("GET");
        expect(url).toContain("/m/v3/user/devices");
        return {
          status: "ok",
          updates_url: "wss://updates.example/ws",
          devices: [
            {
              id: "iot-1",
              name: "Станция",
              state: "online",
              room: { id: "room-1" },
              household_id: "hh-1",
              quasar_info: { device_id: "q1", platform: "yandexstation" },
            },
            { id: "iot-2", name: "Лампа", state: "online" },
          ],
        };
      }),
    });

    const result = await client.fetchDevicesAndUpdatesUrl();
    expect(result.updatesUrl).toBe("wss://updates.example/ws");
    expect(result.speakers).toEqual([
      {
        id: "iot-1",
        quasarId: "q1",
        platform: "yandexstation",
        name: "Станция",
        roomId: "room-1",
        roomName: null,
        householdId: "hh-1",
        householdName: null,
        online: true,
      },
    ]);
    expect(result.onlineByDeviceId.get("iot-1")).toBe(true);
  });

  it("разбирает households[].all[] и дозагружает конфигурацию Станции", async () => {
    const calls: string[] = [];
    const client = new QuasarCloudClient({
      session: stubSession(async (method, url) => {
        calls.push(url);
        if (url === "https://quasar.yandex.ru/devices_online_stats") {
          return { status: "ok", items: [] };
        }
        if (url.endsWith("/m/v3/user/devices")) {
          return {
            status: "ok",
            updates_url: "wss://updates.example/ws",
            households: [
              {
                id: "hh-1",
                name: "Дом",
                rooms: [
                  {
                    id: "room-2",
                    name: "Спальня",
                    devices: [{ id: "iot-station-2" }],
                  },
                  {
                    id: "room-3",
                    name: "Кухня",
                    items: [{ id: "iot-station-3" }],
                  },
                ],
                all: [
                  {
                    id: "iot-station",
                    name: "Станция",
                    type: "devices.types.smart_speaker.yandex.station",
                    quasar_info: {
                      device_id: "q1",
                      platform: "yandexstation",
                    },
                  },
                  {
                    id: "iot-lamp",
                    name: "Лампа",
                    type: "devices.types.light",
                    state: "online",
                  },
                  {
                    id: "iot-station-2",
                    name: "Мини",
                    type: "devices.types.smart_speaker.yandex.station.mini",
                    state: "offline",
                  },
                  {
                    id: "iot-station-3",
                    name: "Станция Макс",
                    type: "devices.types.smart_speaker.yandex.station.max",
                    quasar_info: {
                      device_id: "q3",
                      platform: "yandexstation_2",
                    },
                  },
                ],
                unconfigured_devices: [{ id: "iot-station", name: "Дубликат" }],
              },
            ],
          };
        }
        if (url.endsWith("/m/user/devices/iot-station-2/configuration")) {
          return {
            status: "ok",
            quasar_info: { device_id: "q2", platform: "yandexstation_2" },
          };
        }
        throw new Error(`Неожиданный запрос ${method} ${url}`);
      }),
    });

    const result = await client.fetchDevicesAndUpdatesUrl();

    expect(result.updatesUrl).toBe("wss://updates.example/ws");
    expect(result.speakers).toEqual([
      {
        id: "iot-station",
        quasarId: "q1",
        platform: "yandexstation",
        name: "Станция",
        roomId: null,
        roomName: null,
        householdId: "hh-1",
        householdName: "Дом",
        online: true,
      },
      {
        id: "iot-station-2",
        quasarId: "q2",
        platform: "yandexstation_2",
        name: "Мини",
        roomId: "room-2",
        roomName: "Спальня",
        householdId: "hh-1",
        householdName: "Дом",
        online: false,
      },
      {
        id: "iot-station-3",
        quasarId: "q3",
        platform: "yandexstation_2",
        name: "Станция Макс",
        roomId: "room-3",
        roomName: "Кухня",
        householdId: "hh-1",
        householdName: "Дом",
        online: true,
      },
    ]);
    expect(result.onlineByDeviceId.get("iot-station-2")).toBe(false);
    expect(result.onlineByDeviceId.get("iot-lamp")).toBe(true);
    expect(result.onlineByDeviceId.has("iot-station")).toBe(false);
    expect(calls.filter((url) => url.endsWith("/configuration"))).toEqual([
      "https://iot.quasar.yandex.ru/m/user/devices/iot-station-2/configuration",
    ]);
  });

  it("подхватывает реальный online из devices_online_stats по quasarId", async () => {
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        if (url === "https://quasar.yandex.ru/devices_online_stats") {
          return {
            status: "ok",
            items: [
              { id: "q1", online: true },
              { id: "q2", online: false },
            ],
          };
        }
        expect(method).toBe("GET");
        return {
          status: "ok",
          devices: [
            {
              id: "iot-1",
              name: "Станция",
              state: "offline",
              quasar_info: { device_id: "q1", platform: "yandexstation" },
            },
            {
              id: "iot-2",
              name: "Мини",
              state: "online",
              quasar_info: { device_id: "q2", platform: "yandexstation_2" },
            },
            {
              id: "iot-3",
              name: "Макс",
              state: "offline",
              quasar_info: { device_id: "q3", platform: "yandexstation_2" },
            },
          ],
        };
      }),
    });

    const result = await client.fetchDevicesAndUpdatesUrl();
    expect(
      result.speakers.map((speaker) => [speaker.quasarId, speaker.online]),
    ).toEqual([
      ["q1", true],
      ["q2", false],
      ["q3", false],
    ]);
  });

  it("мягко переживает ошибку devices_online_stats", async () => {
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        if (url === "https://quasar.yandex.ru/devices_online_stats") {
          throw new Error("stats unavailable");
        }
        return {
          status: "ok",
          devices: [
            {
              id: "iot-1",
              name: "Станция",
              state: "online",
              quasar_info: { device_id: "q1", platform: "yandexstation" },
            },
            {
              id: "iot-2",
              name: "Мини",
              state: "offline",
              quasar_info: { device_id: "q2", platform: "yandexstation_2" },
            },
          ],
        };
      }),
    });

    const result = await client.fetchDevicesAndUpdatesUrl();
    expect(
      result.speakers.map((speaker) => [speaker.quasarId, speaker.online]),
    ).toEqual([
      ["q1", true],
      ["q2", false],
    ]);
  });

  it("создаёт сценарий один раз и запускает TTS", async () => {
    const calls: { method: string; url: string; body: unknown }[] = [];
    const client = new QuasarCloudClient({
      session: stubSession((method, url, body) => {
        calls.push({ method, url, body });
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return { status: "ok", scenarios: [] };
        }
        if (method === "POST" && url.endsWith("/m/v4/user/scenarios")) {
          return { status: "ok", scenario_id: "scn-new" };
        }
        return { status: "ok" };
      }),
    });

    await client.say("q1", "  Привет  ");
    await client.say("q1", "Ещё раз");

    const creates = calls.filter(
      (call) =>
        call.method === "POST" && call.url.endsWith("/m/v4/user/scenarios"),
    );
    expect(creates).toHaveLength(1);
    const createBody = creates[0]?.body as {
      steps: {
        type: string;
        parameters: {
          items: {
            type: string;
            value: {
              capabilities: {
                state: { instance: string; value: { text: string } };
              }[];
            };
          }[];
        };
      }[];
    };
    expect(createBody.steps[0]?.type).toBe("scenarios.steps.actions.v2");
    expect(
      createBody.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state,
    ).toEqual({ instance: "tts", value: { text: "пустышка" } });

    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(2);
    const body = puts[0]?.body as {
      triggers: { trigger: { type: string; value: string } }[];
      steps: {
        type: string;
        parameters: {
          items: {
            id: string;
            type: string;
            value: {
              id: string;
              item_type: string;
              capabilities: {
                type: string;
                state: { instance: string; value: { text: string } };
              }[];
            };
          }[];
        };
      }[];
    };
    expect(body.triggers[0]?.trigger.type).toBe("scenario.trigger.voice");
    expect(body.triggers[0]?.trigger.value).toBe(encodeSpeakerTrigger("q1"));
    expect(body.steps[0]?.type).toBe("scenarios.steps.actions.v2");
    const item = body.steps[0]?.parameters.items[0];
    expect(item?.id).toBe("q1");
    expect(item?.type).toBe("step.action.item.device");
    expect(item?.value.id).toBe("q1");
    expect(item?.value.item_type).toBe("device");
    const capability = item?.value.capabilities[0];
    expect(capability?.type).toBe("devices.capabilities.quasar");
    expect(capability?.state.instance).toBe("tts");
    expect(capability?.state.value.text).toBe("Привет");
    const actions = calls.filter((call) => call.url.endsWith("/actions"));
    expect(actions.map((call) => call.url)).toEqual([
      "https://iot.quasar.yandex.ru/m/user/scenarios/scn-new/actions",
      "https://iot.quasar.yandex.ru/m/user/scenarios/scn-new/actions",
    ]);
  });

  it("переиспользует существующий сценарий по триггеру", async () => {
    const calls: { method: string; url: string }[] = [];
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        calls.push({ method, url });
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              {
                id: "scn-existing",
                triggers: [{ value: encodeSpeakerTrigger("q1") }],
              },
            ],
          };
        }
        return { status: "ok" };
      }),
    });

    await client.say("q1", "Привет");
    expect(
      calls.filter((call) => call.method === "POST" && call.url.includes("/v4/")),
    ).toHaveLength(0);
    expect(calls.some((call) => call.method === "PUT" && call.url.endsWith("/scn-existing"))).toBe(true);
  });

  it("находит существующий сценарий с вложенным trigger", async () => {
    const calls: { method: string; url: string }[] = [];
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        calls.push({ method, url });
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              {
                id: "scn-nested",
                triggers: [
                  {
                    trigger: {
                      type: "scenario.trigger.voice",
                      value: encodeSpeakerTrigger("q1"),
                    },
                  },
                ],
              },
            ],
          };
        }
        return { status: "ok" };
      }),
    });

    await client.say("q1", "Привет");
    expect(
      calls.filter((call) => call.method === "POST" && call.url.includes("/v4/")),
    ).toHaveLength(0);
    expect(
      calls.some(
        (call) => call.method === "PUT" && call.url.endsWith("/scn-nested"),
      ),
    ).toBe(true);
  });

  it("пересоздаёт сценарий после 404 на PUT", async () => {
    const calls: { method: string; url: string }[] = [];
    let created = 0;
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        calls.push({ method, url });
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return { status: "ok", scenarios: [] };
        }
        if (method === "POST" && url.endsWith("/m/v4/user/scenarios")) {
          created += 1;
          return { status: "ok", scenario_id: `scn-${created}` };
        }
        if (method === "PUT" && url.endsWith("/scn-1")) {
          throw new QuasarHttpError(404, "not found");
        }
        return { status: "ok" };
      }),
    });

    await client.say("q1", "Привет");
    expect(created).toBe(2);
    const actionCalls = calls.filter((call) => call.url.endsWith("/actions"));
    expect(actionCalls.at(-1)?.url).toContain("/scn-2/actions");
  });

  it("отправляет текстовую команду и действия плеера", async () => {
    interface ScenarioBody {
      triggers: { trigger: { type: string; value: string } }[];
      steps: {
        type: string;
        parameters: {
          items: {
            id: string;
            type: string;
            value: {
              id: string;
              item_type: string;
              capabilities: {
                type: string;
                state: { instance: string; value: unknown };
              }[];
            };
          }[];
        };
      }[];
    }
    const puts: { state: { instance: string; value: unknown } }[] = [];
    let textCommandBody: ScenarioBody | undefined;
    const client = new QuasarCloudClient({
      session: stubSession((method, url, body) => {
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              {
                id: "scn-1",
                triggers: [{ value: encodeSpeakerTrigger("q1") }],
              },
            ],
          };
        }
        if (method === "PUT") {
          const parsed = body as ScenarioBody;
          const state =
            parsed.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state;
          if (state !== undefined) puts.push({ state });
          textCommandBody ??= parsed;
        }
        return { status: "ok" };
      }),
    });

    await client.sendTextCommand("q1", "включи свет");
    expect(puts.at(-1)?.state).toEqual({
      instance: "text_action",
      value: "включи свет",
    });
    expect(textCommandBody?.triggers[0]?.trigger.type).toBe(
      "scenario.trigger.voice",
    );
    expect(textCommandBody?.triggers[0]?.trigger.value).toBe(
      encodeSpeakerTrigger("q1"),
    );
    expect(textCommandBody?.steps[0]?.type).toBe("scenarios.steps.actions.v2");
    const textItem = textCommandBody?.steps[0]?.parameters.items[0];
    expect(textItem?.type).toBe("step.action.item.device");
    expect(textItem?.value.item_type).toBe("device");
    expect(textItem?.value.capabilities[0]?.type).toBe(
      "devices.capabilities.quasar.server_action",
    );

    await client.cloudPlayerAction("q1", "play");
    expect(puts.at(-1)?.state.value).toBe("продолжи");
    await client.cloudPlayerAction("q1", "pause");
    expect(puts.at(-1)?.state.value).toBe("пауза");
    await client.cloudPlayerAction("q1", "next");
    expect(puts.at(-1)?.state.value).toBe("следующий трек");
    await client.cloudPlayerAction("q1", "prev");
    expect(puts.at(-1)?.state.value).toBe("предыдущий трек");
    await client.cloudPlayerAction("q1", "volume", 0.7);
    expect(puts.at(-1)?.state.value).toBe("громкость 7");
  });

  it("бросает ошибку при status: error на PUT сценария", async () => {
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              {
                id: "scn-1",
                triggers: [{ value: encodeSpeakerTrigger("q1") }],
              },
            ],
          };
        }
        if (method === "PUT") {
          return { status: "error", message: "Сценарий не найден" };
        }
        return { status: "ok" };
      }),
    });

    await expect(client.say("q1", "Привет")).rejects.toThrow(
      "Сценарий не найден",
    );
  });

  it("бросает ошибку при status: error на запуске actions", async () => {
    const client = new QuasarCloudClient({
      session: stubSession((method, url) => {
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              {
                id: "scn-1",
                triggers: [{ value: encodeSpeakerTrigger("q1") }],
              },
            ],
          };
        }
        if (method === "POST" && url.endsWith("/actions")) {
          return { status: "error", code: "BAD_ACTION" };
        }
        return { status: "ok" };
      }),
    });

    await expect(client.sendTextCommand("q1", "включи свет")).rejects.toThrow(
      "BAD_ACTION",
    );
  });

  it("обрезает слишком длинный текст до 100 символов", async () => {
    const puts: string[] = [];
    const client = new QuasarCloudClient({
      session: stubSession((method, url, body) => {
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              {
                id: "scn-1",
                triggers: [{ value: encodeSpeakerTrigger("q1") }],
              },
            ],
          };
        }
        if (method === "PUT") {
          const parsed = body as {
            steps: {
              parameters: {
                items: {
                  value: {
                    capabilities: {
                      state: { value: { text: string } };
                    }[];
                  };
                }[];
              };
            }[];
          };
          puts.push(
            parsed.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state
              .value.text ?? "",
          );
        }
        return { status: "ok" };
      }),
    });
    await client.say("q1", "я".repeat(400));
    expect(puts.at(-1)).toHaveLength(100);
  });

  it("sayChunks озвучивает 2 чанка с паузой между ними", async () => {
    const texts: string[] = [];
    const delays: number[] = [];
    const client = new QuasarCloudClient({
      session: stubSession((method, url, body) => {
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              { id: "scn-1", triggers: [{ value: encodeSpeakerTrigger("q1") }] },
            ],
          };
        }
        if (method === "PUT") {
          const parsed = body as {
            steps: {
              parameters: {
                items: {
                  value: {
                    capabilities: {
                      state: { value: { text: string } };
                    }[];
                  };
                }[];
              };
            }[];
          };
          texts.push(
            parsed.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state
              .value.text ?? "",
          );
        }
        return { status: "ok" };
      }),
      delayImpl: async (ms) => {
        delays.push(ms);
      },
    });

    await client.sayChunks("q1", ["Первый чанк.", "Второй чанк."]);
    expect(texts).toEqual(["Первый чанк.", "Второй чанк."]);
    expect(delays).toHaveLength(1);
    expect(delays[0]).toBeGreaterThanOrEqual(2_000);
  });

  it("sayChunks прерывается по AbortSignal", async () => {
    const texts: string[] = [];
    const controller = new AbortController();
    const client = new QuasarCloudClient({
      session: stubSession((method, url, body) => {
        if (method === "GET" && url.endsWith("/m/user/scenarios")) {
          return {
            status: "ok",
            scenarios: [
              { id: "scn-1", triggers: [{ value: encodeSpeakerTrigger("q1") }] },
            ],
          };
        }
        if (method === "PUT") {
          const parsed = body as {
            steps: {
              parameters: {
                items: {
                  value: {
                    capabilities: {
                      state: { value: { text: string } };
                    }[];
                  };
                }[];
              };
            }[];
          };
          texts.push(
            parsed.steps[0]?.parameters.items[0]?.value.capabilities[0]?.state
              .value.text ?? "",
          );
        }
        return { status: "ok" };
      }),
      delayImpl: async () => {
        controller.abort();
      },
    });

    await client.sayChunks(
      "q1",
      ["Первый чанк.", "Второй чанк.", "Третий чанк."],
      controller.signal,
    );
    expect(texts).toEqual(["Первый чанк."]);
  });

  it("sayChunks без текста бросает ошибку", async () => {
    const client = new QuasarCloudClient({
      session: stubSession(() => ({ status: "ok" })),
    });
    await expect(client.sayChunks("q1", ["  ", ""])).rejects.toThrow(
      "Текст для озвучивания пуст.",
    );
  });
});

describe("parseMdnsPacket", () => {
  it("разбирает SRV + TXT + A с compression pointers", () => {
    const chunks: Buffer[] = [];
    let offset = 0;
    const push = (buf: Buffer): void => {
      chunks.push(buf);
      offset += buf.length;
    };
    const header = Buffer.alloc(12);
    header.writeUInt16BE(0x8400, 2);
    header.writeUInt16BE(4, 6);
    push(header);

    const serviceName = encodeDnsName("_yandexio._tcp.local");
    const instanceName = encodeDnsName("station-1._yandexio._tcp.local");
    const instanceOffset = offset + serviceName.length + 10;
    push(recordHeader(serviceName, 12, instanceName.length));
    push(instanceName);

    const srvName = pointerTo(instanceOffset);
    const targetName = encodeDnsName("station-1.local");
    const targetOffset = offset + srvName.length + 10 + 6;
    const srvData = Buffer.alloc(6 + targetName.length);
    srvData.writeUInt16BE(0, 0);
    srvData.writeUInt16BE(0, 2);
    srvData.writeUInt16BE(12345, 4);
    targetName.copy(srvData, 6);
    push(recordHeader(srvName, 33, srvData.length));
    push(srvData);

    const txtData = Buffer.concat([
      txtEntry("deviceId", "station-1"),
      txtEntry("platform", "yandexstation"),
    ]);
    push(recordHeader(pointerTo(instanceOffset), 16, txtData.length));
    push(txtData);

    const addressData = Buffer.from([192, 168, 1, 42]);
    push(recordHeader(pointerTo(targetOffset), 1, addressData.length));
    push(addressData);

    const packet = Buffer.concat(chunks);
    expect(parseMdnsPacket(packet)).toEqual([
      {
        deviceId: "station-1",
        platform: "yandexstation",
        host: "192.168.1.42",
        port: 12345,
      },
    ]);
  });

  it("возвращает пустой список для мусора", () => {
    expect(parseMdnsPacket(Buffer.from([1, 2, 3]))).toEqual([]);
  });
});

function encodeDnsName(name: string): Buffer {
  const parts: Buffer[] = [];
  for (const label of name.split(".")) {
    const encoded = Buffer.from(label, "utf8");
    parts.push(Buffer.from([encoded.length]), encoded);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

function pointerTo(offset: number): Buffer {
  return Buffer.from([0xc0 | (offset >> 8), offset & 0xff]);
}

function recordHeader(name: Buffer, type: number, length: number): Buffer {
  const buf = Buffer.alloc(name.length + 10);
  name.copy(buf, 0);
  let offset = name.length;
  buf.writeUInt16BE(type, offset);
  offset += 2;
  buf.writeUInt16BE(1, offset);
  offset += 2;
  buf.writeUInt32BE(120, offset);
  offset += 4;
  buf.writeUInt16BE(length, offset);
  return buf;
}

function txtEntry(key: string, value: string): Buffer {
  const entry = Buffer.from(`${key}=${value}`, "utf8");
  return Buffer.concat([Buffer.from([entry.length]), entry]);
}

class FakeSocket {
  readonly sent: string[] = [];
  closed = false;
  readonly url: string;
  private readonly handlers = new Map<
    string,
    (...args: unknown[]) => void
  >();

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
      queueMicrotask(() => {
        this.emit("message", JSON.stringify({ id: requestId }));
      });
    }
  }

  close(): void {
    this.closed = true;
  }

  emit(event: string, ...args: unknown[]): void {
    this.handlers.get(event)?.(...args);
  }
}

function fakeSession(): QuasarSession {
  return {
    getGlagolToken: async () => "conversation-token",
  } as unknown as QuasarSession;
}

describe("GlagolManager", () => {
  async function connect(options: {
    now?: () => number;
    throttleMs?: number;
  } = {}): Promise<{
    manager: GlagolManager;
    socket: FakeSocket;
    updates: StationUpdate[];
  }> {
    const sockets: FakeSocket[] = [];
    const updates: StationUpdate[] = [];
    const manager = new GlagolManager({
      session: fakeSession(),
      discoverImpl: async () => [
        {
          deviceId: "q1",
          platform: "yandexstation",
          host: "192.168.1.10",
          port: 8443,
        },
      ],
      wsFactory: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      onStationUpdate: (update) => updates.push(update),
      throttleMs: options.throttleMs ?? 500,
      now: options.now ?? Date.now,
    });
    await manager.sync([{ quasarId: "q1", platform: "yandexstation" }]);
    await waitUntil(() => sockets.length === 1);
    const socket = sockets[0] as FakeSocket;
    socket.emit("open");
    await waitUntil(() => manager.isConnected("q1"));
    return { manager, socket, updates };
  }

  it("подключается по локальному WS и шлёт softwareVersion", async () => {
    const { manager, socket } = await connect();
    expect(socket.url).toBe("wss://192.168.1.10:8443");
    const first = JSON.parse(socket.sent[0] ?? "{}") as {
      conversationToken?: string;
      payload?: { command?: string };
    };
    expect(first.conversationToken).toBe("conversation-token");
    expect(first.payload?.command).toBe("softwareVersion");
    expect(manager.connectedCount).toBe(1);
  });

  it("обновляет playerState и игнорирует progress", async () => {
    let now = 1_000;
    const { socket, updates, manager } = await connect({
      throttleMs: 500,
      now: () => now,
    });

    socket.emit(
      "message",
      JSON.stringify({
        payload: {
          playerState: {
            playing: true,
            volume: 0.4,
            aliceState: "listening",
            title: "Песня",
            subtitle: "Артист",
            hasNext: true,
            hasPrev: false,
            progress: 10,
          },
        },
      }),
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.player).toEqual({
      playing: true,
      volume: 0.4,
      aliceState: "listening",
      title: "Песня",
      subtitle: "Артист",
      hasNext: true,
      hasPrev: false,
    });

    socket.emit(
      "message",
      JSON.stringify({
        payload: {
          playerState: {
            playing: true,
            volume: 0.4,
            aliceState: "listening",
            title: "Песня",
            subtitle: "Артист",
            hasNext: true,
            hasPrev: false,
            progress: 99,
          },
        },
      }),
    );
    await sleep(20);
    expect(updates).toHaveLength(1);

    now = 1_100;
    socket.emit(
      "message",
      JSON.stringify({
        payload: {
          playerState: {
            playing: true,
            volume: 0.4,
            aliceState: "listening",
            title: "Другая",
            subtitle: "Артист",
            hasNext: true,
            hasPrev: false,
          },
        },
      }),
    );
    expect(updates).toHaveLength(1);
    now = 1_600;
    await sleep(500);
    expect(updates).toHaveLength(2);
    expect(updates[1]?.player.title).toBe("Другая");
    expect(manager.getPlayerState("q1")?.title).toBe("Другая");
  });

  it("разбирает реальный пакет Glagol: requestId и state", async () => {
    class SilentSocket extends FakeSocket {
      send(data: string): void {
        this.sent.push(data);
      }
    }
    const sockets: SilentSocket[] = [];
    const updates: StationUpdate[] = [];
    const manager = new GlagolManager({
      session: fakeSession(),
      discoverImpl: async () => [
        {
          deviceId: "q1",
          platform: "yandexstation",
          host: "192.168.1.10",
          port: 8443,
        },
      ],
      wsFactory: (url) => {
        const socket = new SilentSocket(url);
        sockets.push(socket);
        return socket;
      },
      onStationUpdate: (update) => updates.push(update),
      throttleMs: 0,
      now: () => 1_000,
    });
    await manager.sync([{ quasarId: "q1", platform: "yandexstation" }]);
    await waitUntil(() => sockets.length === 1);
    const socket = sockets[0] as SilentSocket;
    socket.emit("open");
    await waitUntil(() => manager.isConnected("q1"));

    const pending = manager.sendCommand("q1", { command: "play" });
    const sent = JSON.parse(socket.sent.at(-1) ?? "{}") as { id: string };
    socket.emit(
      "message",
      JSON.stringify({
        requestId: sent.id,
        status: "SUCCESS",
        state: {
          playing: true,
          volume: 0.5,
          aliceState: "IDLE",
          playerState: {
            title: "Песня",
            subtitle: "Артист",
            hasNext: true,
            hasPrev: true,
          },
        },
      }),
    );

    await expect(pending).resolves.toMatchObject({ status: "SUCCESS" });
    expect(updates.at(-1)?.player).toEqual({
      playing: true,
      volume: 0.5,
      aliceState: "IDLE",
      title: "Песня",
      subtitle: "Артист",
      hasNext: true,
      hasPrev: true,
    });
    manager.stop();
  });

  it("отправляет play/stop/setVolume/sendText и ждёт ответ", async () => {
    const { manager, socket } = await connect();
    const commands = [
      { command: "play" },
      { command: "stop" },
      { command: "setVolume", volume: 0.3 },
      { command: "sendText", text: "привет" },
    ];
    for (const command of commands) {
      const pending = manager.sendCommand("q1", command);
      await waitUntil(() => {
        const last = socket.sent.at(-1);
        if (last === undefined) return false;
        return (JSON.parse(last) as { payload?: { command?: string } }).payload
          ?.command === command.command;
      });
      await expect(pending).resolves.toBeTruthy();
    }
  });

  it("stop закрывает все локальные сокеты", async () => {
    const { manager, socket } = await connect();
    manager.stop();
    expect(socket.closed).toBe(true);
    expect(manager.connectedCount).toBe(0);
    expect(manager.isConnected("q1")).toBe(false);
  });
});

describe("QuasarRealtimeClient", () => {
  it("разбирает update_states и чисто останавливается", async () => {
    const sockets: FakeSocket[] = [];
    const states: { id: string }[][] = [];
    const statuses: boolean[] = [];
    const client = new QuasarRealtimeClient({
      getUpdatesUrl: async () => "wss://updates.example/ws",
      getCookieHeader: () => COOKIE,
      onDeviceStates: (devices) => states.push(devices),
      onStatusChange: (connected) => statuses.push(connected),
      wsFactory: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
    });

    client.start();
    await waitUntil(() => sockets.length === 1);
    const socket = sockets[0] as FakeSocket;
    socket.emit("open");
    expect(client.isConnected()).toBe(true);
    expect(statuses).toEqual([true]);

    socket.emit(
      "message",
      JSON.stringify({
        operation: "update_states",
        message: JSON.stringify({
          updated_devices: [
            { id: "dev-1", state: "online", capabilities: [{ type: "x" }] },
          ],
        }),
      }),
    );
    expect(states).toHaveLength(1);
    expect(states[0]?.[0]?.id).toBe("dev-1");

    client.stop();
    expect(socket.closed).toBe(true);
    expect(client.isConnected()).toBe(false);
    await sleep(30);
    expect(sockets).toHaveLength(1);
  });
});
