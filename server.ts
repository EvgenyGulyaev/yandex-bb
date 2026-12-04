import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  connectionStateSchema,
  dialogSettingsSchema,
  favoritesSchema,
  notifyReplyModeSchema,
  notifyScopeSchema,
  notifySettingsSchema,
  smartHomeActionSchema,
  smartHomeSnapshotSchema,
  smartHomeStationSchema,
  threadNotifyStateSchema,
  threadNotifyStationSchema,
  type ConnectionState,
  type DialogSettings,
  type Favorites,
  type NotifyReplyMode,
  type NotifySettings,
  type SmartHomeCapability,
  type SmartHomeSnapshot,
  type SmartHomeStation,
  type StationPlayerState,
  type ThreadNotifyStation,
} from "./src/shared/schema";
import {
  MAX_ALICE_TTS_LENGTH,
  cleanMarkdownForSpeech,
  cleanThreadTitle,
  formatThreadStatusSpeech,
  splitTextIntoSpeechChunks,
} from "./src/quasar/speech-format";
import { summarizeForSpeechWithLlm } from "./src/quasar/llm-summary";
import {
  OfficialYandexProvider,
  connectionStateOf,
} from "./src/provider/official-yandex";
import type { SmartHomeProvider } from "./src/provider/types";
import {
  aliceDialogRequestSchema,
  buildAliceResponse,
  extractDialogUserId,
  formatThreadListForAlice,
  matchQuestionOption,
  matchThreadByTarget,
  parseAliceIntent,
  parseApprovalDecision,
  type AliceIntent,
  type SelectableDialogThread,
} from "./src/quasar/alice-dialog";
import { QuasarSession } from "./src/quasar/session";
import {
  QuasarCloudClient,
  type PlayerAction,
  type QuasarSpeakerInfo,
} from "./src/quasar/cloud";
import {
  QuasarRealtimeClient,
  type QuasarWsFactory,
} from "./src/quasar/realtime";
import {
  GlagolManager,
  emptyPlayerState,
  type GlagolCommandPayload,
} from "./src/quasar/glagol";
import {
  discoverYandexStations,
  type DiscoveredStation,
} from "./src/quasar/mdns";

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
      showGroups: z.boolean(),
      quasarConfigured: z.boolean(),
      quasarRealtime: z.boolean(),
      glagolLocal: z.boolean(),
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
      showGroups: z.boolean(),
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
  panelHeartbeat: {
    input: z.null(),
    output: z.object({
      quasarConfigured: z.boolean(),
      realtimeConnected: z.boolean(),
      localStations: z.number().int(),
    }),
  },
  quasarTestConnection: {
    input: z.null(),
    output: z.object({
      ok: z.boolean(),
      speakerCount: z.number().int().optional(),
      localCount: z.number().int().optional(),
      error: z.string().optional(),
    }),
  },
  getStations: {
    input: z.null(),
    output: z.object({
      quasarConfigured: z.boolean(),
      realtimeConnected: z.boolean(),
      stations: z.array(smartHomeStationSchema),
      notify: notifySettingsSchema,
      error: z.string().nullable(),
    }),
  },
  stationSay: {
    input: z
      .object({
        deviceId: z.string().min(1),
        text: z.string().trim().min(1).max(300),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  stationCommand: {
    input: z
      .object({
        deviceId: z.string().min(1),
        text: z.string().trim().min(1).max(300),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  stationPlayer: {
    input: z
      .object({
        deviceId: z.string().min(1),
        action: z.enum(["play", "pause", "next", "prev", "volume"]),
        volume: z.number().min(0).max(1).optional(),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), error: z.string().optional() }),
  },
  setNotifySettings: {
    input: z
      .object({
        stationId: z.string().optional(),
        onIdle: z.boolean().optional(),
        onFailed: z.boolean().optional(),
        onInteraction: z.boolean().optional(),
        scope: notifyScopeSchema.optional(),
        replyMode: notifyReplyModeSchema.optional(),
        llmBaseUrl: z.string().max(300).optional(),
        llmModel: z.string().max(120).optional(),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), notify: notifySettingsSchema }),
  },
  getThreadNotifyStates: {
    input: z.object({ threadIds: z.array(z.string().min(1)).max(100) }).strict(),
    output: z.object({
      quasarConfigured: z.boolean(),
      notify: notifySettingsSchema,
      stations: z.array(threadNotifyStationSchema),
      states: z.record(z.string(), threadNotifyStateSchema),
    }),
  },
  setThreadNotify: {
    input: z
      .object({
        threadId: z.string().min(1),
        enabled: z.boolean(),
        stationId: z.string().optional(),
      })
      .strict(),
    output: z.object({
      ok: z.boolean(),
      threadId: z.string(),
      enabled: z.boolean(),
      stationId: z.string().nullable(),
      error: z.string().optional(),
    }),
  },
  speakMessage: {
    input: z
      .object({
        text: z.string().trim().min(1).max(20_000),
        threadId: z.string().min(1).optional(),
        stationId: z.string().min(1).optional(),
      })
      .strict(),
    output: z.object({
      ok: z.boolean(),
      spokenText: z.string().optional(),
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
  getDialogSettings: {
    input: z.null(),
    output: dialogSettingsSchema,
  },
  setDialogSettings: {
    input: z
      .object({
        enabled: z.boolean().optional(),
        allowedUserId: z.string().max(128).optional(),
        skillId: z.string().max(128).optional(),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), dialog: dialogSettingsSchema }),
  },
});

export const STATE_CHANGED = "state-changed";
export const FAVORITES_KEY = "favorites";
export const ONLINE_STATES_KEY = "online-states";
export const THREAD_NOTIFY_KEY = "thread-notify";
export const DIALOG_CONTEXT_KEY = "dialog-context";
export const DIALOG_WEBHOOK_PATH = "/api/v1/plugins/alice-smart-home/http/alice-dialog";
const SNAPSHOT_TTL_MS = 2_000;
const ONLINE_CACHE_TTL_MS = 10 * 60_000;
const PROBE_CONCURRENCY = 2;
const PROBE_BATCH_DELAY_MS = 250;

const onlineStateEntrySchema = z.object({
  state: connectionStateSchema,
  checkedAt: z.number(),
});
const onlineStatesSchema = z.record(z.string(), onlineStateEntrySchema);
const threadNotifyOverridesSchema = z.record(
  z.string(),
  z.object({ enabled: z.boolean(), stationId: z.string().optional() }),
);

type OnlineStateEntry = z.infer<typeof onlineStateEntrySchema>;
type ThreadNotifyOverride = z.infer<typeof threadNotifyOverridesSchema>[string];
const dialogContextSchema = z.object({
  threadId: z.string().nullable(),
  threadTitle: z.string().nullable(),
  lastSpokenText: z.string().nullable(),
  updatedAt: z.number(),
});
type DialogContext = z.infer<typeof dialogContextSchema>;

interface ProbeDetails {
  capabilities: SmartHomeCapability[];
  lastUpdated: number | null;
  checkedAt: number;
}

export interface PluginDeps {
  fetchImpl?: typeof fetch;
  llmFetchImpl?: typeof fetch;
  quasarDelayImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  baseUrl?: string;
  probeOnlineStates?: boolean;
  quasarFetchImpl?: typeof fetch;
  quasarWsFactory?: QuasarWsFactory;
  quasarDiscoverImpl?: (options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }) => Promise<DiscoveredStation[]>;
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
      showGroups: {
        type: "boolean",
        label: "Показывать группы устройств",
        default: false,
      },
      quasarCookie: {
        type: "string",
        label: "Cookie Яндекса (Quasar, опционально)",
        secret: true,
      },
      quasarRealtime: {
        type: "boolean",
        label: "Quasar Realtime (WebSocket при открытой панели)",
        default: true,
      },
      glagolLocal: {
        type: "boolean",
        label: "Локальное управление Станциями (Glagol Wi-Fi)",
        default: true,
      },
      notifyStationId: {
        type: "string",
        label: "Станция для голосовых уведомлений BB",
        default: "",
      },
      notifyOnThreadIdle: {
        type: "boolean",
        label: "Озвучивать завершение треда BB",
        default: false,
      },
      notifyOnThreadFailed: {
        type: "boolean",
        label: "Озвучивать ошибку треда BB",
        default: false,
      },
      notifyOnInteraction: {
        type: "boolean",
        label: "Озвучивать ожидание ответа в BB",
        default: false,
      },
      notifyScope: {
        type: "select",
        label: "Какие треды озвучивать",
        options: ["selected", "all"],
        experimental_optionLabels: {
          selected: "Только выбранные треды",
          all: "Все треды",
        },
        default: "selected",
      },
      notifyReplyMode: {
        type: "select",
        label: "Формат озвучки ответа",
        options: ["summary", "chunks", "llm", "status"],
        experimental_optionLabels: {
          summary: "Кратко (до 100 симв., 0 токенов)",
          chunks: "Чанками (до ~280 симв., 0 токенов)",
          llm: "LLM-выжимка (до 100 симв.)",
          status: "Только статус треда",
        },
        default: "summary",
      },
      notifyLlmBaseUrl: {
        type: "string",
        label: "LLM Base URL для выжимки (OpenAI-compatible)",
        default: "",
      },
      notifyLlmModel: {
        type: "string",
        label: "LLM Модель для выжимки",
        default: "",
      },
      notifyLlmApiKey: {
        type: "string",
        label: "LLM API-ключ для выжимки (опционально)",
        secret: true,
      },
      dialogEnabled: {
        type: "boolean",
        label: "Принимать голосовые команды от Алисы (Webhook)",
        default: true,
      },
      dialogAllowedUserId: {
        type: "string",
        label: "Разрешённый user_id Яндекса (Яндекс Диалоги)",
        default: "",
      },
      dialogSkillId: {
        type: "string",
        label: "ID навыка Яндекс Диалогов (опционально)",
        default: "",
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
    const deviceOnlineCache = new Map<string, OnlineStateEntry>();
    const deviceDetails = new Map<string, ProbeDetails>();

    const storedStates = onlineStatesSchema.safeParse(
      await bb.storage.kv.get<unknown>(ONLINE_STATES_KEY),
    );
    if (storedStates.success) {
      for (const [deviceId, entry] of Object.entries(storedStates.data)) {
        deviceOnlineCache.set(deviceId, entry);
      }
    }

    const threadNotifyOverrides = new Map<string, ThreadNotifyOverride>();
    const storedThreadNotify = threadNotifyOverridesSchema.safeParse(
      await bb.storage.kv.get<unknown>(THREAD_NOTIFY_KEY),
    );
    if (storedThreadNotify.success) {
      for (const [threadId, entry] of Object.entries(storedThreadNotify.data)) {
        threadNotifyOverrides.set(threadId, entry);
      }
    }

    async function persistThreadNotifyOverrides(): Promise<void> {
      const payload: Record<string, ThreadNotifyOverride> = {};
      for (const [threadId, entry] of threadNotifyOverrides) {
        payload[threadId] = entry;
      }
      await bb.storage.kv.set(THREAD_NOTIFY_KEY, payload).catch(() => {});
    }

    let dialogContext: DialogContext = {
      threadId: null,
      threadTitle: null,
      lastSpokenText: null,
      updatedAt: 0,
    };
    const dialogThreadTitles = new Map<string, string>();
    const dialogLastSpokenByThread = new Map<string, string>();
    let lastSeenDialogUserId: string | null = null;
    const storedDialogContext = dialogContextSchema.safeParse(
      await bb.storage.kv.get<unknown>(DIALOG_CONTEXT_KEY),
    );
    if (storedDialogContext.success) {
      dialogContext = storedDialogContext.data;
    }

    async function persistDialogContext(): Promise<void> {
      await bb.storage.kv.set(DIALOG_CONTEXT_KEY, dialogContext).catch(() => {});
    }

    function speakableThreadTitle(raw: string | null | undefined): string | null {
      const title = cleanThreadTitle(raw ?? null);
      return title === "" ? null : title;
    }

    async function rememberDialogThread(input: {
      threadId: string;
      threadTitle?: string | null;
      lastSpokenText?: string | null;
    }): Promise<void> {
      const sameThread = dialogContext.threadId === input.threadId;
      const title =
        input.threadTitle !== undefined && input.threadTitle !== null
          ? speakableThreadTitle(input.threadTitle)
          : null;
      if (title !== null) dialogThreadTitles.set(input.threadId, title);
      if (
        input.lastSpokenText !== undefined &&
        input.lastSpokenText !== null &&
        input.lastSpokenText.trim() !== ""
      ) {
        dialogLastSpokenByThread.set(input.threadId, input.lastSpokenText);
      }
      dialogContext = {
        threadId: input.threadId,
        threadTitle: title ?? (sameThread ? dialogContext.threadTitle : null),
        lastSpokenText:
          input.lastSpokenText !== undefined && input.lastSpokenText !== null
            ? input.lastSpokenText
            : sameThread
              ? dialogContext.lastSpokenText
              : (dialogLastSpokenByThread.get(input.threadId) ?? null),
        updatedAt: Date.now(),
      };
      await persistDialogContext();
      publishStateChanged("dialog-context");
    }

    async function clearDialogThread(): Promise<void> {
      dialogContext = {
        threadId: null,
        threadTitle: null,
        lastSpokenText: null,
        updatedAt: Date.now(),
      };
      await persistDialogContext();
      publishStateChanged("dialog-context");
    }

    async function refreshDialogThreadTitle(threadId: string): Promise<void> {
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        const title = speakableThreadTitle(thread.title ?? thread.titleFallback);
        if (title !== null) {
          dialogThreadTitles.set(threadId, title);
          if (dialogContext.threadId === threadId) {
            dialogContext = { ...dialogContext, threadTitle: title };
            await persistDialogContext();
          }
        }
      } catch {
        // Название треда — необязательное уточнение.
      }
    }

    async function listSelectableDialogThreads(): Promise<SelectableDialogThread[]> {
      const ids: string[] = [];
      const activeId = dialogContext.threadId;
      if (activeId !== null && activeId !== "") ids.push(activeId);
      for (const [threadId, entry] of threadNotifyOverrides) {
        if (entry.enabled) ids.push(threadId);
      }
      const unique: string[] = [];
      for (const id of ids) {
        if (!unique.includes(id)) unique.push(id);
        if (unique.length >= 5) break;
      }
      const threads: SelectableDialogThread[] = [];
      for (const id of unique) {
        let title = dialogThreadTitles.get(id) ?? null;
        if (title === null) {
          try {
            const thread = await bb.sdk.threads.get({ threadId: id });
            title = speakableThreadTitle(thread.title ?? thread.titleFallback);
          } catch {
            title = null;
          }
          if (title !== null) dialogThreadTitles.set(id, title);
        }
        threads.push({ id, title: title ?? id });
      }
      return threads;
    }

    function dialogSettingsFrom(values: SettingsValues): DialogSettings {
      return {
        enabled: values.dialogEnabled !== false,
        allowedUserId:
          typeof values.dialogAllowedUserId === "string"
            ? values.dialogAllowedUserId.trim()
            : "",
        skillId:
          typeof values.dialogSkillId === "string"
            ? values.dialogSkillId.trim()
            : "",
        webhookPath: DIALOG_WEBHOOK_PATH,
        lastThreadId: dialogContext.threadId,
        lastThreadTitle: dialogContext.threadTitle,
        lastSeenUserId: lastSeenDialogUserId,
      };
    }

    let probeController: AbortController | null = null;
    let probing = false;

    function invalidateCache(): void {
      cachedSnapshot = null;
      cachedAt = 0;
    }

    function persistOnlineStates(): void {
      const payload: Record<string, OnlineStateEntry> = {};
      for (const [deviceId, entry] of deviceOnlineCache) {
        payload[deviceId] = entry;
      }
      void bb.storage.kv.set(ONLINE_STATES_KEY, payload).catch(() => {});
    }

    function knownConnectionState(deviceId: string): ConnectionState | null {
      const cached = deviceOnlineCache.get(deviceId);
      if (cached === undefined) return null;
      if (cached.state === "online" || cached.state === "offline") {
        return cached.state;
      }
      return null;
    }

    function needsReprobe(deviceId: string): boolean {
      const cached = deviceOnlineCache.get(deviceId);
      if (cached === undefined || cached.state === "unknown") return true;
      return Date.now() - cached.checkedAt > ONLINE_CACHE_TTL_MS;
    }

    function rememberConnectionState(deviceId: string, state: ConnectionState): void {
      deviceOnlineCache.set(deviceId, { state, checkedAt: Date.now() });
    }

    function rememberDeviceDetails(
      deviceId: string,
      capabilities: SmartHomeCapability[],
      lastUpdated: number | null,
    ): boolean {
      const existing = deviceDetails.get(deviceId);
      if (
        existing !== undefined &&
        existing.lastUpdated === lastUpdated &&
        JSON.stringify(existing.capabilities) === JSON.stringify(capabilities)
      ) {
        return false;
      }
      deviceDetails.set(deviceId, {
        capabilities,
        lastUpdated,
        checkedAt: Date.now(),
      });
      return true;
    }

    function applyOnlineCache(snapshot: SmartHomeSnapshot): SmartHomeSnapshot {
      let changed = false;
      const devices = snapshot.devices.map((device) => {
        let next = device;
        const known = knownConnectionState(device.id);
        const cached = deviceOnlineCache.get(device.id);
        if (known !== null) {
          const fresh =
            cached !== undefined &&
            Date.now() - cached.checkedAt <= ONLINE_CACHE_TTL_MS;
          const trusted =
            next.connectionState === "unknown" || fresh || known === "offline";
          if (trusted && next.connectionState !== known) {
            next = { ...next, connectionState: known };
            changed = true;
          }
        }
        const details = deviceDetails.get(device.id);
        if (details !== undefined && details.capabilities.length > 0) {
          const fresh =
            details.lastUpdated === null ||
            next.lastUpdated === null ||
            details.lastUpdated >= next.lastUpdated;
          if (
            fresh &&
            JSON.stringify(next.capabilities) !== JSON.stringify(details.capabilities)
          ) {
            next = {
              ...next,
              capabilities: details.capabilities,
              lastUpdated: details.lastUpdated ?? next.lastUpdated,
            };
            changed = true;
          }
        }
        return next;
      });
      return changed ? { ...snapshot, devices } : snapshot;
    }

    function clearOnlineCache(): void {
      deviceOnlineCache.clear();
      deviceDetails.clear();
    }

    function probePriority(deviceId: string): number {
      const cached = deviceOnlineCache.get(deviceId);
      return cached === undefined || cached.state === "unknown" ? 0 : 1;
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
      hideSensors: boolean,
      force: boolean,
    ): void {
      if (!probeOnlineStates || probing) return;
      const getDetails = activeProvider.getDeviceDetails?.bind(activeProvider);
      const getState = activeProvider.getDeviceState?.bind(activeProvider);
      if (getDetails === undefined && getState === undefined) return;

      const targets = snapshot.devices.filter((device) => {
        if (device.capabilities.length === 0) return false;
        if (hideSensors && isSensorType(device.type)) return false;
        return force || needsReprobe(device.id);
      });
      if (targets.length === 0) return;

      targets.sort(
        (left, right) => probePriority(left.id) - probePriority(right.id),
      );

      const snapshotStates = new Map(
        snapshot.devices.map((device) => [device.id, device.connectionState]),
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
                let state: ConnectionState;
                if (getDetails !== undefined) {
                  const details = await getDetails(device.id, controller.signal);
                  if (controller.signal.aborted) return;
                  state = details.connectionState;
                  if (details.capabilities !== undefined) {
                    if (
                      rememberDeviceDetails(
                        device.id,
                        details.capabilities,
                        details.lastUpdated ?? null,
                      )
                    ) {
                      changed = true;
                    }
                  }
                } else if (getState !== undefined) {
                  state = await getState(device.id, controller.signal);
                  if (controller.signal.aborted) return;
                } else {
                  return;
                }
                rememberConnectionState(device.id, state);
                if (
                  state !== "unknown" &&
                  snapshotStates.get(device.id) !== state
                ) {
                  changed = true;
                }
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
          if (stopped || controller.signal.aborted) break;
          if (changed) {
            if (cachedSnapshot !== null) {
              cachedSnapshot = applyOnlineCache(cachedSnapshot);
            }
            persistOnlineStates();
            publishStateChanged("online-probe");
            changed = false;
          }
          if (index + PROBE_CONCURRENCY < targets.length) {
            await probeDelay(PROBE_BATCH_DELAY_MS, controller.signal);
          }
        }

        if (!controller.signal.aborted) persistOnlineStates();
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

    const PANEL_LEASE_MS = 75_000;
    const QUASAR_DEVICES_TTL_MS = 5_000;
    const NOTIFY_COOLDOWN_MS = 5_000;

    let leaseExpiresAt = 0;
    let leaseTimer: ReturnType<typeof setTimeout> | null = null;
    let quasarSession: QuasarSession | null = null;
    let quasarCloud: QuasarCloudClient | null = null;
    let quasarCookieKey: string | null = null;
    let quasarRealtimeClient: QuasarRealtimeClient | null = null;
    let quasarGlagol: GlagolManager | null = null;
    let quasarRealtimeConnected = false;
    let quasarLocalStations = 0;
    let quasarSpeakers: QuasarSpeakerInfo[] = [];
    let quasarSpeakersAt = 0;
    let quasarUpdatesUrl: string | null = null;
    let quasarSpeakersInflight: Promise<QuasarSpeakerInfo[]> | null = null;
    const quasarPlayerStates = new Map<string, StationPlayerState>();
    const notifyCooldowns = new Map<string, number>();
    const stationSpeechControllers = new Map<string, AbortController>();

    type SettingsValues = Awaited<ReturnType<typeof settings.get>>;

    function quasarCookie(): string {
      const value = settingsValues.quasarCookie;
      return typeof value === "string" ? value.trim() : "";
    }

    function isQuasarConfigured(): boolean {
      return quasarCookie() !== "";
    }

    function notifySettingsFrom(values: SettingsValues): NotifySettings {
      const llmBaseUrl =
        typeof values.notifyLlmBaseUrl === "string"
          ? values.notifyLlmBaseUrl.trim()
          : "";
      const llmModel =
        typeof values.notifyLlmModel === "string"
          ? values.notifyLlmModel.trim()
          : "";
      return {
        stationId:
          typeof values.notifyStationId === "string"
            ? values.notifyStationId.trim()
            : "",
        onIdle: values.notifyOnThreadIdle === true,
        onFailed: values.notifyOnThreadFailed === true,
        onInteraction: values.notifyOnInteraction === true,
        scope: values.notifyScope === "all" ? "all" : "selected",
        replyMode: replyModeFrom(values.notifyReplyMode),
        llmBaseUrl,
        llmModel,
        // ponytail: секрет notifyLlmApiKey наружу не отдаём — только флаг.
        llmConfigured: llmBaseUrl !== "" && llmModel !== "",
      };
    }

    function resolveThreadNotify(
      threadId: string,
      notify: NotifySettings,
    ): { enabled: boolean; stationId: string | null; explicitEnabled: boolean } {
      const override = threadNotifyOverrides.get(threadId);
      if (override !== undefined) {
        const trimmed = override.stationId?.trim() ?? "";
        return {
          enabled: override.enabled,
          stationId:
            trimmed !== ""
              ? trimmed
              : notify.stationId !== ""
                ? notify.stationId
                : null,
          explicitEnabled: override.enabled,
        };
      }
      return {
        enabled: notify.scope === "all",
        stationId: notify.stationId !== "" ? notify.stationId : null,
        explicitEnabled: false,
      };
    }

    function quasarError(cause: unknown): string {
      const raw = cause instanceof Error ? cause.message : String(cause);
      return quasarSession === null
        ? raw.slice(0, 300)
        : quasarSession.sanitize(raw);
    }

    function getQuasarClients(): {
      session: QuasarSession;
      cloud: QuasarCloudClient;
    } | null {
      const cookie = quasarCookie();
      if (cookie === "") return null;
      if (
        quasarSession !== null &&
        quasarCloud !== null &&
        quasarCookieKey === cookie
      ) {
        return { session: quasarSession, cloud: quasarCloud };
      }
      stopQuasarClients();
      const session = new QuasarSession({
        rawCookie: cookie,
        ...(deps.quasarFetchImpl === undefined
          ? {}
          : { fetchImpl: deps.quasarFetchImpl }),
      });
      const cloud = new QuasarCloudClient({
        session,
        ...(deps.quasarDelayImpl === undefined
          ? {}
          : { delayImpl: deps.quasarDelayImpl }),
      });
      quasarSession = session;
      quasarCloud = cloud;
      quasarCookieKey = cookie;
      quasarSpeakers = [];
      quasarSpeakersAt = 0;
      quasarUpdatesUrl = null;
      quasarSpeakersInflight = null;
      return { session, cloud };
    }

    function stopQuasarClients(): void {
      if (quasarRealtimeClient !== null) {
        quasarRealtimeClient.stop();
        quasarRealtimeClient = null;
      }
      quasarRealtimeConnected = false;
      if (quasarGlagol !== null) {
        quasarGlagol.stop();
        quasarGlagol = null;
      }
      quasarLocalStations = 0;
      quasarPlayerStates.clear();
    }

    function resetQuasarClients(): void {
      stopQuasarClients();
      quasarSession = null;
      quasarCloud = null;
      quasarCookieKey = null;
      quasarSpeakers = [];
      quasarSpeakersAt = 0;
      quasarUpdatesUrl = null;
      quasarSpeakersInflight = null;
    }

    async function loadQuasarSpeakers(
      force = false,
    ): Promise<QuasarSpeakerInfo[]> {
      const clients = getQuasarClients();
      if (clients === null) {
        throw new Error(
          "Cookie Яндекса не задан. Добавьте его в настройках плагина.",
        );
      }
      const now = Date.now();
      if (
        !force &&
        quasarSpeakers.length > 0 &&
        now - quasarSpeakersAt < QUASAR_DEVICES_TTL_MS
      ) {
        return quasarSpeakers;
      }
      if (!force && quasarSpeakersInflight !== null) {
        return quasarSpeakersInflight;
      }
      const request = clients.cloud
        .fetchDevicesAndUpdatesUrl()
        .then((result) => {
          quasarSpeakers = result.speakers;
          quasarSpeakersAt = Date.now();
          quasarUpdatesUrl = result.updatesUrl;
          return result.speakers;
        })
        .finally(() => {
          if (quasarSpeakersInflight === request) quasarSpeakersInflight = null;
        });
      quasarSpeakersInflight = request;
      return request;
    }

    async function resolveStationQuasarId(deviceId: string): Promise<string> {
      try {
        const speakers =
          quasarSpeakers.length > 0
            ? quasarSpeakers
            : await loadQuasarSpeakers();
        const speaker = speakers.find(
          (candidate) =>
            candidate.id === deviceId || candidate.quasarId === deviceId,
        );
        return speaker?.quasarId ?? deviceId;
      } catch {
        return deviceId;
      }
    }

    function ensureQuasarRealtime(clients: {
      session: QuasarSession;
      cloud: QuasarCloudClient;
    }): void {
      if (settingsValues.quasarRealtime !== true) return;
      if (quasarRealtimeClient !== null) return;
      const client = new QuasarRealtimeClient({
        getUpdatesUrl: async () => {
          await loadQuasarSpeakers();
          return quasarUpdatesUrl;
        },
        getCookieHeader: () => clients.session.cookieHeader,
        onDeviceStates: (devices) => {
          for (const device of devices) {
            const state = connectionStateOf(device.state);
            if (state !== "unknown") {
              rememberConnectionState(device.id, state);
            }
          }
          publishStateChanged("quasar-realtime");
        },
        onStatusChange: (connected) => {
          quasarRealtimeConnected = connected;
        },
        ...(deps.quasarWsFactory === undefined
          ? {}
          : { wsFactory: deps.quasarWsFactory }),
      });
      quasarRealtimeClient = client;
      client.start();
    }

    function ensureQuasarGlagol(clients: {
      session: QuasarSession;
      cloud: QuasarCloudClient;
    }): GlagolManager | null {
      if (settingsValues.glagolLocal !== true) return null;
      if (quasarGlagol !== null) return quasarGlagol;
      quasarGlagol = new GlagolManager({
        session: clients.session,
        onStationUpdate: (update) => {
          quasarPlayerStates.set(update.quasarId, update.player);
          quasarLocalStations = quasarGlagol?.connectedCount ?? 0;
        },
        ...(deps.quasarDiscoverImpl === undefined
          ? {}
          : { discoverImpl: deps.quasarDiscoverImpl }),
        ...(deps.quasarWsFactory === undefined
          ? {}
          : { wsFactory: deps.quasarWsFactory }),
      });
      return quasarGlagol;
    }

    async function startQuasarServices(): Promise<void> {
      const clients = getQuasarClients();
      if (clients === null) {
        stopQuasarClients();
        return;
      }
      ensureQuasarRealtime(clients);
      const manager = ensureQuasarGlagol(clients);
      if (manager === null) return;
      const speakers = await loadQuasarSpeakers();
      await manager.sync(
        speakers.map((speaker) => ({
          quasarId: speaker.quasarId,
          platform: speaker.platform,
        })),
      );
      quasarLocalStations = manager.connectedCount;
    }

    function usePanelLease(): void {
      leaseExpiresAt = Date.now() + PANEL_LEASE_MS;
      if (leaseTimer !== null) clearTimeout(leaseTimer);
      leaseTimer = setTimeout(() => {
        leaseTimer = null;
        leaseExpiresAt = 0;
        stopQuasarClients();
      }, PANEL_LEASE_MS);
      leaseTimer.unref?.();
    }

    async function activateQuasar(): Promise<void> {
      usePanelLease();
      if (!isQuasarConfigured()) {
        stopQuasarClients();
        return;
      }
      try {
        await startQuasarServices();
      } catch (cause) {
        bb.log.warn(`[quasar] не удалось запустить сервисы: ${quasarError(cause)}`);
      }
    }

    function applyQuasarFeatures(snapshot: SmartHomeSnapshot): SmartHomeSnapshot {
      const configured = isQuasarConfigured();
      return {
        ...snapshot,
        features: {
          ...snapshot.features,
          stationTts: configured,
          stationCommands: configured,
          realtimePush: configured && settingsValues.quasarRealtime === true,
        },
      };
    }

    async function notifyThread(
      kind: "idle" | "failed" | "interaction",
      thread: {
        id: string;
        title: string | null;
        titleFallback: string | null;
      },
      lastAssistantText?: string | null,
    ): Promise<void> {
      if (!isQuasarConfigured()) return;
      const notify = notifySettingsFrom(settingsValues);
      const resolved = resolveThreadNotify(thread.id, notify);
      if (!resolved.enabled || resolved.stationId === null) return;

      const anyEventEnabled = notify.onIdle || notify.onFailed || notify.onInteraction;
      if (!(resolved.explicitEnabled && !anyEventEnabled)) {
        const enabled =
          kind === "idle"
            ? notify.onIdle
            : kind === "failed"
              ? notify.onFailed
              : notify.onInteraction;
        if (!enabled) return;
      }

      const now = Date.now();
      const last = notifyCooldowns.get(thread.id) ?? 0;
      if (now - last < NOTIFY_COOLDOWN_MS) return;
      notifyCooldowns.set(thread.id, now);

      const fallbackStatus = formatThreadStatusSpeech(
        "idle",
        thread.title ?? thread.titleFallback,
      );
      const chunks =
        kind === "idle"
          ? await buildSpeechChunksForText(
              lastAssistantText ?? "",
              notify,
              fallbackStatus,
            )
          : [formatThreadStatusSpeech(kind, thread.title ?? thread.titleFallback)];

      await speakOnStation(resolved.stationId, chunks);
      await rememberDialogThread({
        threadId: thread.id,
        threadTitle: thread.title ?? thread.titleFallback ?? null,
        lastSpokenText: chunks.join(" "),
      });
    }

    async function buildSpeechChunksForText(
      rawText: string,
      notify: NotifySettings,
      fallback: string,
    ): Promise<string[]> {
      if (notify.replyMode === "status") return [fallback];
      if (notify.replyMode === "chunks") {
        const chunks = splitTextIntoSpeechChunks(rawText);
        return chunks.length > 0 ? chunks : [fallback];
      }
      const short = cleanMarkdownForSpeech(rawText, MAX_ALICE_TTS_LENGTH);
      if (notify.replyMode === "llm" && notify.llmConfigured) {
        const summarized = await summarizeForSpeechWithLlm({
          baseUrl: notify.llmBaseUrl,
          model: notify.llmModel,
          text: rawText,
          ...(typeof settingsValues.notifyLlmApiKey === "string" &&
          settingsValues.notifyLlmApiKey.trim() !== ""
            ? { apiKey: settingsValues.notifyLlmApiKey }
            : {}),
          ...(deps.llmFetchImpl === undefined
            ? {}
            : { fetchImpl: deps.llmFetchImpl }),
        });
        if (summarized !== null && summarized.trim() !== "") {
          return [summarized];
        }
      }
      return [short === "" ? fallback : short];
    }

    async function speakOnStation(
      stationId: string,
      chunks: string[],
    ): Promise<void> {
      const previous = stationSpeechControllers.get(stationId);
      if (previous !== undefined) previous.abort();
      const controller = new AbortController();
      stationSpeechControllers.set(stationId, controller);
      try {
        const clients = getQuasarClients();
        if (clients === null) return;
        await clients.cloud.sayChunks(stationId, chunks, controller.signal);
      } catch (cause) {
        bb.log.warn(
          `[quasar] голосовое уведомление не отправлено: ${quasarError(cause)}`,
        );
      } finally {
        if (stationSpeechControllers.get(stationId) === controller) {
          stationSpeechControllers.delete(stationId);
        }
      }
    }

    bb.events.on("thread.idle", async ({ thread, lastAssistantText }) => {
      await notifyThread("idle", thread, lastAssistantText);
    });
    bb.events.on("thread.failed", async ({ thread }) => {
      await notifyThread("failed", thread);
    });
    bb.events.on("interaction.pending", async ({ thread }) => {
      await notifyThread("interaction", thread);
    });
    bb.events.on("thread.deleted", async ({ thread }) => {
      const removed = threadNotifyOverrides.delete(thread.id);
      notifyCooldowns.delete(thread.id);
      dialogThreadTitles.delete(thread.id);
      dialogLastSpokenByThread.delete(thread.id);
      if (removed) {
        await persistThreadNotifyOverrides();
        publishStateChanged("thread-notify");
      }
      if (dialogContext.threadId === thread.id) {
        await clearDialogThread();
      }
    });

    settings.onChange((next, previous) => {
      const tokenChanged = next.oauthToken !== previous.oauthToken;
      const quasarChanged =
        next.quasarCookie !== previous.quasarCookie ||
        next.quasarRealtime !== previous.quasarRealtime ||
        next.glagolLocal !== previous.glagolLocal;
      settingsValues = next;
      abortProbe();
      if (tokenChanged) {
        clearOnlineCache();
        void bb.storage.kv.set(ONLINE_STATES_KEY, {}).catch(() => {});
      }
      if (quasarChanged) {
        resetQuasarClients();
        usePanelLeaseIfActive();
      }
      invalidateCache();
      publishStateChanged("settings");
    });

    function usePanelLeaseIfActive(): void {
      if (leaseExpiresAt > Date.now()) usePanelLease();
    }

    async function readStations(): Promise<{
      quasarConfigured: boolean;
      realtimeConnected: boolean;
      stations: SmartHomeStation[];
      error: string | null;
    }> {
      if (!isQuasarConfigured()) {
        return {
          quasarConfigured: false,
          realtimeConnected: false,
          stations: [],
          error: null,
        };
      }
      usePanelLease();
      try {
        const clients = getQuasarClients();
        if (clients === null) {
          return {
            quasarConfigured: false,
            realtimeConnected: false,
            stations: [],
            error: null,
          };
        }
        ensureQuasarRealtime(clients);
        const manager = ensureQuasarGlagol(clients);
        const speakers = await loadQuasarSpeakers();
        if (manager !== null) {
          await manager.sync(
            speakers.map((speaker) => ({
              quasarId: speaker.quasarId,
              platform: speaker.platform,
            })),
          );
          quasarLocalStations = manager.connectedCount;
        }
        const stations = speakers.map((speaker) => {
          const local = manager?.isConnected(speaker.quasarId) === true;
          const snapshotDevice = cachedSnapshot?.devices.find(
            (device) => device.id === speaker.id,
          );
          const roomId = speaker.roomId ?? snapshotDevice?.roomId ?? null;
          const householdId =
            speaker.householdId ?? snapshotDevice?.householdId ?? null;
          return {
            id: speaker.id,
            quasarId: speaker.quasarId,
            platform: speaker.platform,
            name: speaker.name,
            roomId,
            roomName:
              speaker.roomName ??
              (roomId === null
                ? null
                : (cachedSnapshot?.rooms.find((room) => room.id === roomId)
                    ?.name ?? null)),
            householdId,
            householdName:
              speaker.householdName ??
              (householdId === null
                ? null
                : (cachedSnapshot?.households.find(
                    (household) => household.id === householdId,
                  )?.name ?? null)),
            online: local ? true : speaker.online,
            mode: local ? ("local" as const) : ("cloud" as const),
            player:
              manager?.getPlayerState(speaker.quasarId) ??
              quasarPlayerStates.get(speaker.quasarId) ??
              emptyPlayerState(),
          };
        });
        return {
          quasarConfigured: true,
          realtimeConnected: quasarRealtimeConnected,
          stations,
          error: null,
        };
      } catch (cause) {
        return {
          quasarConfigured: true,
          realtimeConnected: quasarRealtimeConnected,
          stations: [],
          error: quasarError(cause),
        };
      }
    }

    function cliTextArg(text: string): string {
      return text.trim();
    }

    async function cliResolveStation(
      explicit: string | null,
    ): Promise<{ id: string } | { error: string }> {
      const settingsId =
        typeof settingsValues.notifyStationId === "string"
          ? settingsValues.notifyStationId.trim()
          : "";
      const requested = explicit ?? (settingsId !== "" ? settingsId : null);
      if (requested === null) {
        return {
          error:
            "Станция не выбрана. Укажите --station <id> или настройте «Станция для голосовых уведомлений BB».",
        };
      }
      const stationsResult = await readStations();
      const match = stationsResult.stations.find(
        (station) =>
          station.id === requested || station.quasarId === requested,
      );
      return { id: match?.id ?? requested };
    }

    async function cliStations(json: boolean) {
      if (!isQuasarConfigured()) {
        return {
          exitCode: 1,
          stderr:
            "Cookie Яндекса не задан. Добавьте его в настройках плагина.",
        };
      }
      const result = await readStations();
      if (result.error !== null) {
        return { exitCode: 1, stderr: result.error };
      }
      const list = result.stations.slice(0, 50).map((station) => ({
        id: station.id,
        name: station.name,
        roomName: station.roomName,
        online: station.online,
        mode: station.mode,
      }));
      if (json) {
        return { exitCode: 0, stdout: JSON.stringify(list) };
      }
      if (list.length === 0) {
        return { exitCode: 0, stdout: "Станций не найдено." };
      }
      const lines = list.map(
        (station) =>
          `${station.id}\t${station.name}${
            station.roomName ? ` (${station.roomName})` : ""
          }\t${station.online ? "online" : "offline"}\t${station.mode}`,
      );
      return { exitCode: 0, stdout: lines.join("\n") };
    }

    async function cliStationText(
      kind: "say" | "cmd",
      text: string,
      station: string | null,
    ) {
      const trimmed = cliTextArg(text);
      if (trimmed === "") {
        return {
          exitCode: 1,
          stderr:
            kind === "say"
              ? "Укажите текст для озвучивания."
              : "Укажите текст команды.",
        };
      }
      if (!isQuasarConfigured()) {
        return {
          exitCode: 1,
          stderr:
            "Cookie Яндекса не задан. Добавьте его в настройках плагина.",
        };
      }
      const resolved = await cliResolveStation(station);
      if ("error" in resolved) {
        return { exitCode: 1, stderr: resolved.error };
      }
      try {
        const clients = getQuasarClients();
        if (clients === null) {
          return { exitCode: 1, stderr: "Cookie Яндекса не задан." };
        }
        if (kind === "say") {
          await clients.cloud.say(resolved.id, trimmed);
          return {
            exitCode: 0,
            stdout: `Озвучено на Станции ${resolved.id}.`,
          };
        }
        await clients.cloud.sendTextCommand(resolved.id, trimmed);
        return {
          exitCode: 0,
          stdout: `Команда отправлена Станции ${resolved.id}.`,
        };
      } catch (cause) {
        return { exitCode: 1, stderr: quasarError(cause) };
      }
    }

    bb.cli.register({
      name: "alice-smart-home",
      summary: "Умный дом: Станции, озвучка и команды Алисе",
      commands: [
        {
          name: "stations",
          summary: "Список Станций",
          usage: "bb alice-smart-home stations [--json]",
        },
        {
          name: "say",
          summary: "Озвучить текст на Станции",
          usage:
            "bb alice-smart-home say <text...> [--station <id>]",
        },
        {
          name: "cmd",
          summary: "Отправить команду Алисе на Станции",
          usage:
            "bb alice-smart-home cmd <text...> [--station <id>]",
        },
      ],
      rendersHelp: true,
      run: async (argv) => {
        const parsed = parseCliArgs(argv);
        if (
          parsed.help ||
          parsed.command === null ||
          parsed.command === "help"
        ) {
          return { exitCode: 0, stdout: CLI_HELP };
        }
        if (parsed.error !== null) {
          return { exitCode: 1, stderr: parsed.error };
        }
        switch (parsed.command) {
          case "stations":
            return cliStations(parsed.json);
          case "say":
            return cliStationText(
              "say",
              parsed.text.join(" "),
              parsed.station,
            );
          case "cmd":
            return cliStationText(
              "cmd",
              parsed.text.join(" "),
              parsed.station,
            );
          default:
            return {
              exitCode: 1,
              stderr: `Неизвестная команда «${parsed.command}». ${CLI_USAGE}`,
            };
        }
      },
    });

    function dialogThreadLabel(): string {
      const title = dialogContext.threadTitle?.trim() ?? "";
      if (title !== "") return title;
      const threadId = dialogContext.threadId ?? "";
      return threadId !== "" ? threadId : "без названия";
    }

    function shortDialogError(cause: unknown): string {
      const message = errorMessage(cause).trim();
      return message === "" ? "неизвестная ошибка" : message;
    }

    async function resolvePendingInteraction(
      threadId: string,
      intent: Extract<AliceIntent, { kind: "message" }>,
    ): Promise<string | null> {
      let items: Awaited<
        ReturnType<typeof bb.sdk.threads.interactions.list>
      > = [];
      try {
        items = await bb.sdk.threads.interactions.list({ threadId });
      } catch (cause) {
        bb.log.warn(`[dialog] не удалось прочитать интеракции: ${shortDialogError(cause)}`);
        return null;
      }
      const interaction = items.find((item) => item.status === "pending");
      if (interaction === undefined) return null;

      if (interaction.payload.kind === "approval") {
        const decision = parseApprovalDecision(intent.text);
        if (decision === null) return null;
        try {
          await bb.sdk.threads.interactions.resolve({
            threadId,
            interactionId: interaction.id,
            resolution:
              decision === "deny"
                ? { decision: "deny" }
                : { decision, grantedPermissions: null },
          });
        } catch (cause) {
          bb.log.warn(`[dialog] не удалось подтвердить запрос: ${shortDialogError(cause)}`);
          return "Не удалось подтвердить запрос в треде.";
        }
        return decision === "deny"
          ? "Отклонила запрос в треде."
          : "Подтвердила запрос в треде.";
      }

      if (interaction.payload.kind === "user_question") {
        const questions = interaction.payload.questions;
        const question = questions[0];
        if (questions.length !== 1 || question === undefined) return null;
        const matched = matchQuestionOption(intent.text, question.options ?? []);
        const answers = {
          [question.id]:
            matched !== null
              ? { selected: [matched] }
              : { selected: [], freeText: intent.text },
        };
        try {
          await bb.sdk.threads.interactions.resolve({
            threadId,
            interactionId: interaction.id,
            resolution: { kind: "user_answer", answers },
          });
        } catch (cause) {
          bb.log.warn(`[dialog] не удалось ответить на вопрос: ${shortDialogError(cause)}`);
          return "Не удалось отправить ответ в тред.";
        }
        return `Ответ отправлен в тред ${dialogThreadLabel()}.`;
      }

      return null;
    }

    bb.http.route(
      "POST",
      "/alice-dialog",
      async (c) => {
        let parsed = aliceDialogRequestSchema.safeParse({});
        try {
          parsed = aliceDialogRequestSchema.safeParse(await c.req.json());
        } catch {
          return c.json(
            { ok: false, error: "Invalid Yandex Dialogs payload" },
            400,
          );
        }
        if (!parsed.success) {
          return c.json(
            { ok: false, error: "Invalid Yandex Dialogs payload" },
            400,
          );
        }

        const data = parsed.data;
        const version = data.version;
        const intent = parseAliceIntent(data);
        const isNew = data.session.new;
        const dialog = dialogSettingsFrom(settingsValues);

        if (intent.kind === "ping") {
          return c.json(buildAliceResponse("pong", { endSession: true, version }));
        }
        if (!dialog.enabled) {
          return c.json(
            buildAliceResponse("Приём голосовых команд отключён в настройках БиБи.", {
              endSession: true,
              version,
            }),
          );
        }
        if (dialog.skillId !== "" && data.session.skill_id !== dialog.skillId) {
          return c.json(
            buildAliceResponse("Этот навык не разрешён в настройках БиБи.", {
              endSession: true,
              version,
            }),
          );
        }

        const userId = extractDialogUserId(data);
        if (userId !== "" && userId !== lastSeenDialogUserId) {
          lastSeenDialogUserId = userId;
          publishStateChanged("dialog-user");
        }
        if (
          dialog.allowedUserId !== "" &&
          (userId === "" || userId !== dialog.allowedUserId)
        ) {
          return c.json(
            buildAliceResponse("Доступ запрещён для этого аккаунта Яндекса.", {
              endSession: true,
              version,
            }),
          );
        }

        const endSession = isNew && intent.kind !== "empty";
        const reply = (text: string, options?: { endSession?: boolean }) =>
          c.json(
            buildAliceResponse(text, {
              endSession: options?.endSession ?? endSession,
              version,
            }),
          );
        const threadId = dialogContext.threadId;
        const threadLabel = dialogThreadLabel();
        const noActiveThread =
          "Активный тред не выбран. Включи Алису на нужном треде в БиБи.";

        switch (intent.kind) {
          case "exit":
            return reply("До связи.", { endSession: true });
          case "empty":
            return reply(
              threadId !== null
                ? `Активный тред: ${threadLabel}. Диктуй команду.`
                : "На связи. Активный тред пока не выбран — включи Алису на нужном треде в БиБи.",
              { endSession: false },
            );
          case "status":
            return reply(
              threadId !== null ? `Активный тред: ${threadLabel}.` : noActiveThread,
            );
          case "repeat":
            return reply(dialogContext.lastSpokenText ?? "Последнего ответа ещё нет.");
          case "list_threads": {
            const threads = await listSelectableDialogThreads();
            return reply(formatThreadListForAlice(threads, threadId), {
              endSession: false,
            });
          }
          case "switch_thread": {
            const threads = await listSelectableDialogThreads();
            const match = matchThreadByTarget(threads, intent.target);
            if (match === null) {
              return reply(
                `Не нашла такой тред. ${formatThreadListForAlice(threads, threadId)}`,
                { endSession: false },
              );
            }
            await rememberDialogThread({ threadId: match.id, threadTitle: match.title });
            return reply(`Переключила на тред ${match.title}.`, { endSession: false });
          }
          case "stop": {
            if (threadId === null) return reply(noActiveThread);
            try {
              await bb.sdk.threads.stop({ threadId });
              return reply(`Остановила тред ${threadLabel}.`);
            } catch (cause) {
              bb.log.warn(`[dialog] не удалось остановить тред: ${shortDialogError(cause)}`);
              return reply(`Не удалось остановить тред: ${shortDialogError(cause)}`);
            }
          }
          case "message": {
            if (threadId === null) return reply(noActiveThread);
            const handled = await resolvePendingInteraction(threadId, intent);
            if (handled !== null) return reply(handled);
            try {
              await bb.sdk.threads.send({
                threadId,
                input: [{ type: "text", text: intent.text, mentions: [] }],
                mode: "queue-if-active",
              });
              return reply(`Отправила в тред ${threadLabel}.`);
            } catch (cause) {
              bb.log.warn(`[dialog] не удалось отправить в тред: ${shortDialogError(cause)}`);
              return reply(`Не удалось отправить в тред: ${shortDialogError(cause)}`);
            }
          }
          default:
            return reply("Не понял команду.");
        }
      },
      { auth: "token" },
    );

    bb.rpc.register(rpcContract, {
      getDialogSettings: async () => dialogSettingsFrom(settingsValues),

      setDialogSettings: async ({ enabled, allowedUserId, skillId }) => {
        const patch: Partial<{
          dialogEnabled: boolean;
          dialogAllowedUserId: string;
          dialogSkillId: string;
        }> = {};
        if (enabled !== undefined) patch.dialogEnabled = enabled;
        if (allowedUserId !== undefined) {
          patch.dialogAllowedUserId = allowedUserId.trim();
        }
        if (skillId !== undefined) patch.dialogSkillId = skillId.trim();
        const next = await settings.experimental_set(patch);
        settingsValues = next;
        publishStateChanged("dialog-settings");
        return { ok: true, dialog: dialogSettingsFrom(next) };
      },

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
          showGroups: current.showGroups,
          quasarConfigured: isQuasarConfigured(),
          quasarRealtime: current.quasarRealtime === true,
          glagolLocal: current.glagolLocal === true,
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
          showGroups: current.showGroups,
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
          startProbe(activeProvider, snapshot, current.hideSensors, force === true);
          return {
            configured: true,
            snapshot: applyQuasarFeatures(applyOnlineCache(snapshot)),
            ...base,
            error: null,
          };
        } catch (cause) {
          return {
            configured: true,
            snapshot:
              cachedSnapshot === null
                ? null
                : applyQuasarFeatures(applyOnlineCache(cachedSnapshot)),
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

      panelHeartbeat: async () => {
        await activateQuasar();
        return {
          quasarConfigured: isQuasarConfigured(),
          realtimeConnected: quasarRealtimeConnected,
          localStations: quasarGlagol?.connectedCount ?? quasarLocalStations,
        };
      },

      quasarTestConnection: async () => {
        if (!isQuasarConfigured()) {
          return {
            ok: false,
            error:
              "Cookie Яндекса не задан. Добавьте его в настройках плагина.",
          };
        }
        try {
          const clients = getQuasarClients();
          if (clients === null) {
            return { ok: false, error: "Cookie Яндекса не задан." };
          }
          const result = await clients.cloud.fetchDevicesAndUpdatesUrl();
          let localCount = 0;
          if (settingsValues.glagolLocal === true) {
            const discover = deps.quasarDiscoverImpl ?? discoverYandexStations;
            try {
              localCount = (await discover({ timeoutMs: 2_500 })).length;
            } catch {
              localCount = 0;
            }
          }
          return {
            ok: true,
            speakerCount: result.speakers.length,
            localCount,
          };
        } catch (cause) {
          return { ok: false, error: quasarError(cause) };
        }
      },

      getStations: async () => {
        const notify = notifySettingsFrom(settingsValues);
        return { ...(await readStations()), notify };
      },

      stationSay: async ({ deviceId, text }) => {
        if (!isQuasarConfigured()) {
          return { ok: false, error: "Cookie Яндекса не задан." };
        }
        try {
          const clients = getQuasarClients();
          if (clients === null) {
            return { ok: false, error: "Cookie Яндекса не задан." };
          }
          await clients.cloud.say(deviceId, text);
          return { ok: true };
        } catch (cause) {
          return { ok: false, error: quasarError(cause) };
        }
      },

      stationCommand: async ({ deviceId, text }) => {
        if (!isQuasarConfigured()) {
          return { ok: false, error: "Cookie Яндекса не задан." };
        }
        const manager = quasarGlagol;
        if (manager !== null) {
          const targetQuasarId = await resolveStationQuasarId(deviceId);
          if (manager.isConnected(targetQuasarId)) {
            try {
              await manager.sendCommand(targetQuasarId, {
                command: "sendText",
                text,
              });
              return { ok: true };
            } catch {
              // локальная команда не прошла — пробуем облако
            }
          }
        }
        try {
          const clients = getQuasarClients();
          if (clients === null) {
            return { ok: false, error: "Cookie Яндекса не задан." };
          }
          await clients.cloud.sendTextCommand(deviceId, text);
          return { ok: true };
        } catch (cause) {
          return { ok: false, error: quasarError(cause) };
        }
      },

      stationPlayer: async ({ deviceId, action, volume }) => {
        if (!isQuasarConfigured()) {
          return { ok: false, error: "Cookie Яндекса не задан." };
        }
        const manager = quasarGlagol;
        if (manager !== null) {
          const targetQuasarId = await resolveStationQuasarId(deviceId);
          if (manager.isConnected(targetQuasarId)) {
            try {
              await manager.sendCommand(
                targetQuasarId,
                glagolPayload(action, volume),
              );
              return { ok: true };
            } catch {
              // локальная команда не прошла — пробуем облако
            }
          }
        }
        try {
          const clients = getQuasarClients();
          if (clients === null) {
            return { ok: false, error: "Cookie Яндекса не задан." };
          }
          await clients.cloud.cloudPlayerAction(deviceId, action, volume);
          return { ok: true };
        } catch (cause) {
          return { ok: false, error: quasarError(cause) };
        }
      },

      setNotifySettings: async ({
        stationId,
        onIdle,
        onFailed,
        onInteraction,
        scope,
        replyMode,
        llmBaseUrl,
        llmModel,
      }) => {
        const patch: Partial<{
          notifyStationId: string;
          notifyOnThreadIdle: boolean;
          notifyOnThreadFailed: boolean;
          notifyOnInteraction: boolean;
          notifyScope: string;
          notifyReplyMode: string;
          notifyLlmBaseUrl: string;
          notifyLlmModel: string;
        }> = {};
        if (stationId !== undefined) patch.notifyStationId = stationId;
        if (onIdle !== undefined) patch.notifyOnThreadIdle = onIdle;
        if (onFailed !== undefined) patch.notifyOnThreadFailed = onFailed;
        if (onInteraction !== undefined) {
          patch.notifyOnInteraction = onInteraction;
        }
        if (scope !== undefined) patch.notifyScope = scope;
        if (replyMode !== undefined) patch.notifyReplyMode = replyMode;
        if (llmBaseUrl !== undefined) patch.notifyLlmBaseUrl = llmBaseUrl;
        if (llmModel !== undefined) patch.notifyLlmModel = llmModel;
        const next = await settings.experimental_set(patch);
        settingsValues = next;
        publishStateChanged("notify-settings");
        return { ok: true, notify: notifySettingsFrom(next) };
      },

      getThreadNotifyStates: async ({ threadIds }) => {
        const notify = notifySettingsFrom(settingsValues);
        const configured = isQuasarConfigured();
        let speakers: QuasarSpeakerInfo[] = [];
        if (configured) {
          speakers = quasarSpeakers;
          if (speakers.length === 0) {
            try {
              speakers = await loadQuasarSpeakers();
            } catch {
              speakers = [];
            }
          }
        }
        const stations: ThreadNotifyStation[] = speakers.map((speaker) => ({
          id: speaker.id,
          name: speaker.name,
          roomName: speaker.roomName ?? null,
          online: speaker.online,
        }));
        const states: Record<
          string,
          { enabled: boolean; stationId: string | null }
        > = {};
        for (const threadId of threadIds) {
          const resolved = resolveThreadNotify(threadId, notify);
          states[threadId] = {
            enabled: resolved.enabled,
            stationId: resolved.stationId,
          };
        }
        return {
          quasarConfigured: configured,
          notify,
          stations,
          states,
        };
      },

      setThreadNotify: async ({ threadId, enabled, stationId }) => {
        const notify = notifySettingsFrom(settingsValues);
        if (enabled) {
          if (!isQuasarConfigured()) {
            return {
              ok: false,
              threadId,
              enabled: false,
              stationId: null,
              error:
                "Cookie Яндекса не задан. Настройте Quasar в настройках плагина.",
            };
          }
          const explicitStation =
            stationId !== undefined ? stationId.trim() : undefined;
          const effectiveStation =
            (explicitStation !== undefined && explicitStation !== ""
              ? explicitStation
              : notify.stationId) || "";
          if (effectiveStation === "") {
            return {
              ok: false,
              threadId,
              enabled: false,
              stationId: null,
              error:
                "Станция не выбрана. Выберите Станцию в меню треда или в настройках плагина «Умный дом».",
            };
          }
          threadNotifyOverrides.set(
            threadId,
            explicitStation !== undefined && explicitStation !== ""
              ? { enabled: true, stationId: explicitStation }
              : { enabled: true },
          );
        } else if (notify.scope === "all") {
          threadNotifyOverrides.set(threadId, { enabled: false });
        } else {
          threadNotifyOverrides.delete(threadId);
        }

        await persistThreadNotifyOverrides();
        if (enabled) {
          await rememberDialogThread({ threadId });
          if (dialogContext.threadTitle === null) {
            await refreshDialogThreadTitle(threadId);
          }
        }
        publishStateChanged("thread-notify");
        const resolved = resolveThreadNotify(threadId, notify);
        return {
          ok: true,
          threadId,
          enabled: resolved.enabled,
          stationId: resolved.stationId,
        };
      },

      speakMessage: async ({ text, threadId, stationId }) => {
        if (!isQuasarConfigured()) {
          return { ok: false, error: "Cookie Яндекса не задан." };
        }
        const notify = notifySettingsFrom(settingsValues);
        const explicitStation = stationId?.trim();
        const targetStationId =
          explicitStation !== undefined && explicitStation !== ""
            ? explicitStation
            : threadId !== undefined
              ? resolveThreadNotify(threadId, notify).stationId
              : notify.stationId !== ""
                ? notify.stationId
                : null;
        if (targetStationId === null) {
          return {
            ok: false,
            error:
              "Станция не выбрана. Выберите Станцию в настройках плагина «Умный дом».",
          };
        }
        const spokenChunks = await buildSpeechChunksForText(
          text,
          notify.replyMode === "status"
            ? { ...notify, replyMode: "summary" }
            : notify,
          "",
        );
        const chunks = spokenChunks.filter((chunk) => chunk !== "");
        if (chunks.length === 0) {
          return { ok: false, error: "В сообщении нет текста для озвучки." };
        }
        try {
          await speakOnStation(targetStationId, chunks);
          if (threadId !== undefined && threadId !== "") {
            await rememberDialogThread({
              threadId,
              lastSpokenText: chunks.join(" "),
            });
          }
          return { ok: true, spokenText: chunks.join(" ") };
        } catch (cause) {
          return { ok: false, error: quasarError(cause) };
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
          if (result.ok) {
            rememberConnectionState(deviceId, "online");
            persistOnlineStates();
          } else if (
            /\b(?:DEVICE_UNREACHABLE|OFFLINE)\b/iu.test(result.error ?? "")
          ) {
            rememberConnectionState(deviceId, "offline");
            persistOnlineStates();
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
          const offlineIds = new Set(result.offlineDeviceIds ?? []);
          for (const deviceId of offlineIds) {
            rememberConnectionState(deviceId, "offline");
          }
          if (result.ok) {
            for (const deviceId of deviceIds) {
              if (offlineIds.has(deviceId)) continue;
              rememberConnectionState(deviceId, "online");
            }
          }
          if (offlineIds.size > 0 || result.ok) persistOnlineStates();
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
      if (leaseTimer !== null) {
        clearTimeout(leaseTimer);
        leaseTimer = null;
      }
      leaseExpiresAt = 0;
      resetQuasarClients();
      notifyCooldowns.clear();
      dialogThreadTitles.clear();
      dialogLastSpokenByThread.clear();
      for (const controller of stationSpeechControllers.values()) {
        controller.abort();
      }
      stationSpeechControllers.clear();
      threadNotifyOverrides.clear();
      bb.log.info("disposed");
    });
  };
}

const CLI_USAGE =
  "usage: bb alice-smart-home <stations|say|cmd> [--station <id>] [--json]";

const CLI_HELP = `${CLI_USAGE}

commands:
  stations [--json]                Список Станций (id, name, online, mode)
  say <text...> [--station <id>]   Озвучить текст на Станции
  cmd <text...> [--station <id>]   Отправить текстовую команду Алисе

Если --station не указан, используется Станция из настроек
«Станция для голосовых уведомлений BB».`;

interface CliArgs {
  command: string | null;
  text: string[];
  station: string | null;
  json: boolean;
  help: boolean;
  error: string | null;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    command: null,
    text: [],
    station: null,
    json: false,
    help: false,
    error: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "--json") {
      args.json = true;
      continue;
    }
    if (arg === "--station") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        args.error = "Опция --station требует id Станции.";
      } else {
        args.station = value;
        index += 1;
      }
      continue;
    }
    if (arg.startsWith("--station=")) {
      args.station = arg.slice("--station=".length);
      continue;
    }
    if (arg.startsWith("--")) {
      args.error = `Неизвестная опция «${arg}».`;
      continue;
    }
    if (args.command === null) {
      args.command = arg;
      continue;
    }
    args.text.push(arg);
  }
  return args;
}

function glagolPayload(
  action: PlayerAction,
  volume?: number,
): GlagolCommandPayload {
  switch (action) {
    case "play":
      return { command: "play" };
    case "pause":
      return { command: "stop" };
    case "next":
      return { command: "next" };
    case "prev":
      return { command: "prev" };
    case "volume":
      return {
        command: "setVolume",
        volume: Math.round((volume ?? 0) * 10) / 10,
      };
  }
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

function replyModeFrom(value: unknown): NotifyReplyMode {
  return value === "chunks" || value === "llm" || value === "status"
    ? value
    : "summary";
}

function isSensorType(type: string): boolean {
  return type === "devices.types.sensor" || type.startsWith("devices.types.sensor.");
}

function sanitizeMessage(message: string): string {
  return message.replace(/Bearer\s+[^\s"']+/giu, "Bearer ***").slice(0, 300);
}

export default createPlugin();
