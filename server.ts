import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  favoritesSchema,
  smartHomeActionSchema,
  smartHomeSnapshotSchema,
  type ConnectionState,
  type Favorites,
  type SmartHomeSnapshot,
} from "./src/shared/schema";
import { OfficialYandexProvider } from "./src/provider/official-yandex";
import type { SmartHomeProvider } from "./src/provider/types";

export const rpcContract = defineRpcContract({
  getStatus: {
    input: z.null(),
    output: z.object({
      configured: z.boolean(),
      providerId: z.string(),
      pollIntervalSec: z.number(),
      showOtherDevices: z.boolean(),
      hideOfflineDevices: z.boolean(),
      hideSensors: z.boolean(),
    }),
  },
  getSnapshot: {
    input: z.object({ force: z.boolean().optional() }).strict(),
    output: z.object({
      configured: z.boolean(),
      snapshot: smartHomeSnapshotSchema.nullable(),
      favorites: favoritesSchema,
      pollIntervalSec: z.number(),
      showOtherDevices: z.boolean(),
      hideOfflineDevices: z.boolean(),
      hideSensors: z.boolean(),
      error: z.string().nullable(),
    }),
  },
  testConnection: {
    input: z.null(),
    output: z.object({
      ok: z.boolean(),
      deviceCount: z.number().int().optional(),
      scenarioCount: z.number().int().optional(),
      error: z.string().optional(),
    }),
  },
  deviceAction: {
    input: z
      .object({
        deviceId: z.string().min(1),
        actions: z.array(smartHomeActionSchema).min(1).max(8),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  batchDeviceAction: {
    input: z
      .object({
        deviceIds: z.array(z.string().min(1)).min(1).max(64),
        actions: z.array(smartHomeActionSchema).min(1).max(8),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  groupAction: {
    input: z
      .object({
        groupId: z.string().min(1),
        actions: z.array(smartHomeActionSchema).min(1).max(8),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  runScenario: {
    input: z.object({ scenarioId: z.string().min(1) }).strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  toggleFavorite: {
    input: z
      .object({
        kind: z.enum(["device", "group", "scenario"]),
        id: z.string().min(1),
      })
      .strict(),
    output: z.object({ favorites: favoritesSchema }),
  },
});

export const STATE_CHANGED = "state-changed";
export const FAVORITES_KEY = "favorites";
const SNAPSHOT_TTL_MS = 2_000;
const ONLINE_CACHE_TTL_MS = 5 * 60_000;
const PROBE_CONCURRENCY = 3;
const PROBE_BATCH_DELAY_MS = 120;

export interface PluginDeps {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  probeOnlineStates?: boolean;
}

export function createPlugin(deps: PluginDeps = {}) {
  return async function plugin(bb: BbPluginApi): Promise<void> {
    bb.log.info("loaded");

    const settings = bb.settings.define({
      oauthToken: {
        type: "string",
        label: "OAuth-токен Яндекса",
        secret: true,
      },
      pollIntervalSec: {
        type: "number",
        label: "Автообновление (сек, 0 — выкл)",
        default: 15,
        experimental_schema: z.number().int().min(0).max(300),
      },
      showOtherDevices: {
        type: "boolean",
        label: "Показывать прочие устройства",
        default: true,
      },
      hideOfflineDevices: {
        type: "boolean",
        label: "Скрывать оффлайн-устройства",
        default: true,
      },
      hideSensors: {
        type: "boolean",
        label: "Скрывать датчики",
        default: true,
      },
    });

    let settingsValues = await settings.get();
    const readSettings = async () => settingsValues;

    let provider: SmartHomeProvider | null = null;
    let providerToken: string | null = null;

    function currentProvider(token: string | undefined): SmartHomeProvider | null {
      if (token === undefined || token.trim() === "") return null;
      if (provider !== null && providerToken === token) return provider;
      provider = new OfficialYandexProvider({
        token,
        ...(deps.baseUrl === undefined ? {} : { baseUrl: deps.baseUrl }),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      });
      providerToken = token;
      return provider;
    }

    let cachedSnapshot: SmartHomeSnapshot | null = null;
    let cachedAt = 0;
    let inflight: Promise<SmartHomeSnapshot> | null = null;
    let inflightController: AbortController | null = null;

    const probeOnlineStates = deps.probeOnlineStates !== false;
    const deviceOnlineCache = new Map<
      string,
      { state: ConnectionState; checkedAt: number }
    >();
    let probeController: AbortController | null = null;
    let probing = false;

    function invalidateCache(): void {
      cachedSnapshot = null;
      cachedAt = 0;
    }

    function cachedConnectionState(deviceId: string): ConnectionState | null {
      const cached = deviceOnlineCache.get(deviceId);
      if (cached === undefined) return null;
      if (Date.now() - cached.checkedAt > ONLINE_CACHE_TTL_MS) {
        deviceOnlineCache.delete(deviceId);
        return null;
      }
      return cached.state;
    }

    function rememberConnectionState(deviceId: string, state: ConnectionState): void {
      deviceOnlineCache.set(deviceId, { state, checkedAt: Date.now() });
    }

    function applyOnlineCache(snapshot: SmartHomeSnapshot): SmartHomeSnapshot {
      let changed = false;
      const devices = snapshot.devices.map((device) => {
        if (device.connectionState !== "unknown") return device;
        const cached = cachedConnectionState(device.id);
        if (cached === null) return device;
        changed = true;
        return { ...device, connectionState: cached };
      });
      return changed ? { ...snapshot, devices } : snapshot;
    }

    function clearOnlineCache(): void {
      deviceOnlineCache.clear();
    }

    function abortProbe(): void {
      if (probeController !== null) {
        probeController.abort();
        probeController = null;
      }
      probing = false;
    }

    function startProbe(
      activeProvider: SmartHomeProvider,
      snapshot: SmartHomeSnapshot,
    ): void {
      if (!probeOnlineStates || probing) return;
      const getDeviceState = activeProvider.getDeviceState?.bind(activeProvider);
      if (getDeviceState === undefined) return;

      const targets = snapshot.devices.filter(
        (device) =>
          device.connectionState === "unknown" &&
          cachedConnectionState(device.id) === null,
      );
      if (targets.length === 0) return;

      targets.sort(
        (left, right) =>
          Number(right.capabilities.length > 0) -
          Number(left.capabilities.length > 0),
      );

      const controller = new AbortController();
      probeController = controller;
      probing = true;

      void (async () => {
        let changed = false;
        let stopped = false;
        for (let index = 0; index < targets.length; index += PROBE_CONCURRENCY) {
          if (stopped || controller.signal.aborted) break;
          const batch = targets.slice(index, index + PROBE_CONCURRENCY);
          await Promise.all(
            batch.map(async (device) => {
              if (stopped || controller.signal.aborted) return;
              try {
                const state = await getDeviceState(device.id, controller.signal);
                if (controller.signal.aborted) return;
                rememberConnectionState(device.id, state);
                if (state !== "unknown") changed = true;
              } catch (cause) {
                if (
                  controller.signal.aborted ||
                  (typeof cause === "object" &&
                    cause !== null &&
                    "isRateLimit" in cause &&
                    (cause as { isRateLimit?: unknown }).isRateLimit === true)
                ) {
                  stopped = true;
                }
              }
            }),
          );
          if (stopped) break;
          if (index + PROBE_CONCURRENCY < targets.length) {
            await probeDelay(PROBE_BATCH_DELAY_MS, controller.signal);
          }
        }

        if (!controller.signal.aborted && changed) {
          if (cachedSnapshot !== null) {
            cachedSnapshot = applyOnlineCache(cachedSnapshot);
          }
          publishStateChanged("online-probe");
        }
        if (probeController === controller) probeController = null;
        probing = false;
      })();
    }

    function publishStateChanged(reason: string): void {
      bb.realtime.publish(STATE_CHANGED, { reason });
    }

    async function loadSnapshot(
      activeProvider: SmartHomeProvider,
      force: boolean,
    ): Promise<SmartHomeSnapshot> {
      const now = Date.now();
      if (!force && cachedSnapshot !== null && now - cachedAt < SNAPSHOT_TTL_MS) {
        return cachedSnapshot;
      }
      if (!force && inflight !== null) return inflight;

      if (force && inflightController !== null) inflightController.abort();
      const controller = new AbortController();
      inflightController = controller;
      const request = activeProvider
        .getSnapshot(controller.signal)
        .then((snapshot) => {
          cachedSnapshot = snapshot;
          cachedAt = Date.now();
          return snapshot;
        })
        .finally(() => {
          if (inflightController === controller) inflightController = null;
          if (inflight === request) inflight = null;
        });
      inflight = request;
      return request;
    }

    async function readFavorites(): Promise<Favorites> {
      const raw = await bb.storage.kv.get<unknown>(FAVORITES_KEY);
      const parsed = favoritesSchema.safeParse(raw);
      return parsed.success
        ? parsed.data
        : { deviceIds: [], groupIds: [], scenarioIds: [] };
    }

    settings.onChange((next) => {
      settingsValues = next;
      abortProbe();
      clearOnlineCache();
      invalidateCache();
      publishStateChanged("settings");
    });

    bb.rpc.register(rpcContract, {
      getStatus: async () => {
        const current = await readSettings();
        const token = current.oauthToken;
        return {
          configured: typeof token === "string" && token.trim() !== "",
          providerId: "yandex-official",
          pollIntervalSec: current.pollIntervalSec,
          showOtherDevices: current.showOtherDevices,
          hideOfflineDevices: current.hideOfflineDevices,
          hideSensors: current.hideSensors,
        };
      },

      getSnapshot: async ({ force }) => {
        const current = await readSettings();
        const favorites = await readFavorites();
        const activeProvider = currentProvider(current.oauthToken);
        const base = {
          favorites,
          pollIntervalSec: current.pollIntervalSec,
          showOtherDevices: current.showOtherDevices,
          hideOfflineDevices: current.hideOfflineDevices,
          hideSensors: current.hideSensors,
        };
        if (activeProvider === null) {
          return {
            configured: false,
            snapshot: null,
            ...base,
            error: null,
          };
        }
        try {
          const snapshot = await loadSnapshot(activeProvider, force === true);
          startProbe(activeProvider, snapshot);
          return {
            configured: true,
            snapshot: applyOnlineCache(snapshot),
            ...base,
            error: null,
          };
        } catch (cause) {
          return {
            configured: true,
            snapshot:
              cachedSnapshot === null ? null : applyOnlineCache(cachedSnapshot),
            ...base,
            error: errorMessage(cause),
          };
        }
      },

      testConnection: async () => {
        const current = await readSettings();
        const activeProvider = currentProvider(current.oauthToken);
        if (activeProvider === null) {
          return {
            ok: false,
            error: "OAuth-токен Яндекса не задан. Добавьте его в настройках плагина.",
          };
        }
        try {
          const result = await activeProvider.testConnection();
          const output: {
            ok: boolean;
            deviceCount?: number;
            scenarioCount?: number;
            error?: string;
          } = { ok: result.ok };
          if (result.deviceCount !== undefined) output.deviceCount = result.deviceCount;
          if (result.scenarioCount !== undefined) {
            output.scenarioCount = result.scenarioCount;
          }
          if (result.error !== undefined) output.error = result.error;
          return output;
        } catch (cause) {
          return { ok: false, error: errorMessage(cause) };
        }
      },

      deviceAction: async ({ deviceId, actions }) => {
        const current = await readSettings();
        const activeProvider = currentProvider(current.oauthToken);
        if (activeProvider === null) {
          return { ok: false, error: "OAuth-токен Яндекса не задан." };
        }
        try {
          const result = await activeProvider.executeDeviceAction(deviceId, actions);
          if (
            !result.ok &&
            /\b(?:DEVICE_UNREACHABLE|OFFLINE)\b/iu.test(result.error ?? "")
          ) {
            rememberConnectionState(deviceId, "offline");
          }
          invalidateCache();
          publishStateChanged("device-action");
          return result.ok
            ? { ok: true }
            : { ok: false, error: result.error ?? "Не удалось выполнить команду." };
        } catch (cause) {
          return { ok: false, error: errorMessage(cause) };
        }
      },

      batchDeviceAction: async ({ deviceIds, actions }) => {
        const current = await readSettings();
        const activeProvider = currentProvider(current.oauthToken);
        if (activeProvider === null) {
          return { ok: false, error: "OAuth-токен Яндекса не задан." };
        }
        try {
          const result = await activeProvider.executeBatchDeviceAction(
            deviceIds,
            actions,
          );
          for (const deviceId of result.offlineDeviceIds ?? []) {
            rememberConnectionState(deviceId, "offline");
          }
          invalidateCache();
          publishStateChanged("batch-action");
          return result.ok
            ? { ok: true }
            : {
                ok: false,
                error: result.error ?? "Не удалось выполнить команду.",
              };
        } catch (cause) {
          return { ok: false, error: errorMessage(cause) };
        }
      },

      groupAction: async ({ groupId, actions }) => {
        const current = await readSettings();
        const activeProvider = currentProvider(current.oauthToken);
        if (activeProvider === null) {
          return { ok: false, error: "OAuth-токен Яндекса не задан." };
        }
        try {
          const result = await activeProvider.executeGroupAction(groupId, actions);
          invalidateCache();
          publishStateChanged("group-action");
          return result.ok
            ? { ok: true }
            : { ok: false, error: result.error ?? "Не удалось выполнить команду." };
        } catch (cause) {
          return { ok: false, error: errorMessage(cause) };
        }
      },

      runScenario: async ({ scenarioId }) => {
        const current = await readSettings();
        const activeProvider = currentProvider(current.oauthToken);
        if (activeProvider === null) {
          return { ok: false, error: "OAuth-токен Яндекса не задан." };
        }
        try {
          const result = await activeProvider.runScenario(scenarioId);
          invalidateCache();
          publishStateChanged("scenario");
          return result.ok
            ? { ok: true }
            : { ok: false, error: result.error ?? "Не удалось запустить сценарий." };
        } catch (cause) {
          return { ok: false, error: errorMessage(cause) };
        }
      },

      toggleFavorite: async ({ kind, id }) => {
        const favorites = await readFavorites();
        const key =
          kind === "device"
            ? "deviceIds"
            : kind === "group"
              ? "groupIds"
              : "scenarioIds";
        const list = favorites[key];
        const next = list.includes(id)
          ? list.filter((candidate) => candidate !== id)
          : [...list, id];
        const updated: Favorites = { ...favorites, [key]: next };
        await bb.storage.kv.set(FAVORITES_KEY, updated);
        publishStateChanged("favorites");
        return { favorites: updated };
      },
    });

    bb.onDispose(() => {
      if (inflightController !== null) {
        inflightController.abort();
        inflightController = null;
      }
      abortProbe();
      clearOnlineCache();
      inflight = null;
      invalidateCache();
      bb.log.info("disposed");
    });
  };
}

function probeDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}

function errorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  return sanitizeMessage(message);
}

function sanitizeMessage(message: string): string {
  return message.replace(/Bearer\s+[^\s"']+/giu, "Bearer ***").slice(0, 300);
}

export default createPlugin();
