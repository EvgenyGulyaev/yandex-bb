import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  favoritesSchema,
  smartHomeActionSchema,
  smartHomeSnapshotSchema,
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

export interface PluginDeps {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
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

    function invalidateCache(): void {
      cachedSnapshot = null;
      cachedAt = 0;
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
          return {
            configured: true,
            snapshot,
            ...base,
            error: null,
          };
        } catch (cause) {
          return {
            configured: true,
            snapshot: cachedSnapshot,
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
          invalidateCache();
          publishStateChanged("device-action");
          return result.ok
            ? { ok: true }
            : { ok: false, error: result.error ?? "Не удалось выполнить команду." };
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
      inflight = null;
      invalidateCache();
      bb.log.info("disposed");
    });
  };
}

function errorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  return sanitizeMessage(message);
}

function sanitizeMessage(message: string): string {
  return message.replace(/Bearer\s+[^\s"']+/giu, "Bearer ***").slice(0, 300);
}

export default createPlugin();
