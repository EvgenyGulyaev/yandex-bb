import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  experimental_THREAD_ACTION_GROUPS,
  useComposer,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type {
  PluginMessageActionRegistration,
  PluginThreadActionChoice,
  PluginThreadActionRegistration,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../../server";
import type {
  NotifySettings,
  ThreadNotifyState,
  ThreadNotifyStation,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

const STATE_CHANGED = "state-changed";

const EMPTY_NOTIFY: NotifySettings = {
  stationId: "",
  onIdle: false,
  onFailed: false,
  onInteraction: false,
  scope: "selected",
  replyMode: "summary",
};

export interface ThreadNotifyData {
  quasarConfigured: boolean;
  notify: NotifySettings;
  stations: ThreadNotifyStation[];
  states: Record<string, ThreadNotifyState>;
  pendingIds: ReadonlySet<string>;
  toggleThread(threadId: string): Promise<void>;
  updateThread(
    threadId: string,
    enabled: boolean,
    stationId?: string,
  ): Promise<void>;
}

export interface MessageSpeakData {
  quasarConfigured: boolean;
  speak(text: string): Promise<{ ok: boolean; error?: string }>;
}

export function useThreadNotifyData(
  threadIds: readonly string[],
): ThreadNotifyData {
  const rpc = useRpc<typeof rpcContract>();
  const [quasarConfigured, setQuasarConfigured] = useState(false);
  const [notify, setNotify] = useState<NotifySettings>(EMPTY_NOTIFY);
  const [stations, setStations] = useState<ThreadNotifyStation[]>([]);
  const [states, setStates] = useState<Record<string, ThreadNotifyState>>({});
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [revision, setRevision] = useState(0);
  const key = threadIds.join(",");

  const statesRef = useRef(states);
  const notifyRef = useRef(notify);
  useEffect(() => {
    statesRef.current = states;
  }, [states]);
  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  useRealtime(
    STATE_CHANGED,
    useCallback(() => setRevision((value) => value + 1), []),
  );

  useEffect(() => {
    let cancelled = false;
    rpc
      .call("getThreadNotifyStates", { threadIds: [...threadIds] })
      .then((response) => {
        if (cancelled) return;
        setQuasarConfigured(response.quasarConfigured);
        setNotify(response.notify);
        setStations(response.stations);
        setStates(response.states);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rpc, key, revision]);

  const updateThread = useCallback(
    async (threadId: string, enabled: boolean, stationId?: string) => {
      const previous = statesRef.current[threadId];
      const defaultStationId =
        notifyRef.current.stationId !== "" ? notifyRef.current.stationId : null;

      setPendingIds((current) => {
        const next = new Set(current);
        next.add(threadId);
        return next;
      });
      setStates((current) => ({
        ...current,
        [threadId]: {
          enabled,
          stationId: enabled
            ? stationId !== undefined && stationId !== ""
              ? stationId
              : defaultStationId
            : (previous?.stationId ?? defaultStationId),
        },
      }));

      try {
        const response = await rpc.call("setThreadNotify", {
          threadId,
          enabled,
          ...(stationId === undefined ? {} : { stationId }),
        });
        if (!response.ok) {
          setStates((current) =>
            rollbackThreadState(current, threadId, previous),
          );
          toast.error(response.error ?? "Не удалось переключить озвучку");
          return;
        }
        setStates((current) => ({
          ...current,
          [threadId]: {
            enabled: response.enabled,
            stationId: response.stationId,
          },
        }));
        toast.success(
          response.enabled
            ? "Озвучка на Алисе включена"
            : "Озвучка на Алисе выключена",
        );
      } catch (cause) {
        setStates((current) => rollbackThreadState(current, threadId, previous));
        toast.error(
          cause instanceof Error
            ? cause.message
            : "Не удалось переключить озвучку",
        );
      } finally {
        setPendingIds((current) => {
          const next = new Set(current);
          next.delete(threadId);
          return next;
        });
      }
    },
    [rpc],
  );

  const toggleThread = useCallback(
    async (threadId: string) => {
      const current = statesRef.current[threadId];
      await updateThread(threadId, !(current?.enabled === true));
    },
    [updateThread],
  );

  return {
    quasarConfigured,
    notify,
    stations,
    states,
    pendingIds,
    toggleThread,
    updateThread,
  };
}

export function useMessageSpeakData(threadId: string): MessageSpeakData {
  const rpc = useRpc<typeof rpcContract>();
  const [quasarConfigured, setQuasarConfigured] = useState(false);
  const [revision, setRevision] = useState(0);

  useRealtime(
    STATE_CHANGED,
    useCallback(() => setRevision((value) => value + 1), []),
  );

  useEffect(() => {
    let cancelled = false;
    rpc
      .call("getThreadNotifyStates", { threadIds: [threadId] })
      .then((response) => {
        if (!cancelled) setQuasarConfigured(response.quasarConfigured);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rpc, threadId, revision]);

  const speak = useCallback(
    async (text: string) => {
      try {
        const response = await rpc.call("speakMessage", { text, threadId });
        return response.ok
          ? { ok: true }
          : {
              ok: false,
              ...(response.error === undefined
                ? {}
                : { error: response.error }),
            };
      } catch (cause) {
        return {
          ok: false,
          error:
            cause instanceof Error
              ? cause.message
              : "Не удалось озвучить на Алисе",
        };
      }
    },
    [rpc, threadId],
  );

  return { quasarConfigured, speak };
}

export function AliceComposerNotifyButton() {
  const composer = useComposer();
  const threadId =
    composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const data = useThreadNotifyData(threadId === null ? [] : [threadId]);

  if (threadId === null || !data.quasarConfigured) return null;

  const state = data.states[threadId];
  const enabled = state?.enabled === true;
  const station =
    data.stations.find((candidate) => candidate.id === state?.stationId) ??
    data.stations.find((candidate) => candidate.id === data.notify.stationId);

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={
        enabled
          ? "size-8 bg-primary/15 text-primary"
          : "size-8 text-muted-foreground hover:text-foreground"
      }
      aria-label="Озвучка на Алисе"
      aria-pressed={enabled}
      title={
        enabled
          ? station === undefined
            ? "Озвучка на Алисе включена"
            : `Озвучка на Алисе: ${station.name}`
          : "Включить озвучку ответов на Алисе"
      }
      disabled={data.pendingIds.has(threadId)}
      onClick={() => void data.toggleThread(threadId)}
    >
      <Icon name="alice-smart-home/yandex" className="size-4" />
    </Button>
  );
}

export const aliceHeaderThreadAction: PluginThreadActionRegistration<ThreadNotifyData> =
  {
    id: "alice-notify-header",
    title: "Алиса",
    icon: "alice-smart-home/yandex",
    group: "alice-smart-home",
    placement: "header",
    useData: ({ threadIds }) => useThreadNotifyData(threadIds),
    item: ({ thread, data }) => {
      if (!data.quasarConfigured) return null;
      const state = data.states[thread.id];
      const enabled = state?.enabled === true;
      const station =
        data.stations.find((candidate) => candidate.id === state?.stationId) ??
        data.stations.find(
          (candidate) => candidate.id === data.notify.stationId,
        );
      return {
        label: enabled ? "Алиса: вкл" : "Алиса",
        detail: enabled
          ? station === undefined
            ? "Озвучка на Алисе включена"
            : `Озвучка на Алисе: ${station.name}`
          : station === undefined
            ? "Выберите Станцию в меню треда или в настройках «Умный дом»"
            : `Включить озвучку ответов на Алисе (${station.name})`,
        icon: "alice-smart-home/yandex",
        run: () => data.toggleThread(thread.id),
      };
    },
  };

export const aliceMenuThreadAction: PluginThreadActionRegistration<ThreadNotifyData> =
  {
    id: "alice-notify-menu",
    title: "Озвучка на Алисе",
    icon: "alice-smart-home/yandex",
    group: experimental_THREAD_ACTION_GROUPS.settings,
    order: 50,
    useData: ({ threadIds }) => useThreadNotifyData(threadIds),
    item: ({ thread, data }) => {
      if (!data.quasarConfigured) return null;
      const state = data.states[thread.id];
      const enabled = state?.enabled === true;
      const stateStationId = state?.stationId ?? null;
      const items: PluginThreadActionChoice[] = [
        { id: "off", label: "Выкл", selected: !enabled },
      ];
      if (data.notify.stationId !== "") {
        const defaultStation = data.stations.find(
          (candidate) => candidate.id === data.notify.stationId,
        );
        items.push({
          id: "default",
          label: `По умолчанию (${defaultStation?.name ?? data.notify.stationId})`,
          selected: enabled && stateStationId === data.notify.stationId,
        });
      }
      for (const station of data.stations) {
        const label = station.roomName
          ? `${station.name} · ${station.roomName}`
          : station.name;
        items.push({
          id: `station:${station.id}`,
          label: station.online ? label : `${label} · оффлайн`,
          selected:
            enabled &&
            stateStationId === station.id &&
            (data.notify.stationId === "" ||
              stateStationId !== data.notify.stationId),
        });
      }
      return {
        label: "Озвучка на Алисе",
        detail: enabled ? "Включена" : "Выключена",
        icon: "alice-smart-home/yandex",
        choices: { items },
        run: ({ value }) => {
          if (value === undefined || value === "off") {
            return data.updateThread(thread.id, false);
          }
          if (value === "default") {
            return data.updateThread(thread.id, true);
          }
          if (value.startsWith("station:")) {
            return data.updateThread(
              thread.id,
              true,
              value.slice("station:".length),
            );
          }
          return undefined;
        },
      };
    },
  };

export const aliceSpeakMessageAction: PluginMessageActionRegistration<MessageSpeakData> =
  {
    id: "alice-speak",
    title: "Озвучить на Алисе",
    icon: "alice-smart-home/yandex",
    experimental_placement: "inline",
    experimental_useData: ({ threadId }) => useMessageSpeakData(threadId),
    experimental_item: ({ message, data }) => {
      if (
        !data.quasarConfigured ||
        message.role !== "assistant" ||
        !message.experimental_settled ||
        message.text.trim() === ""
      ) {
        return null;
      }
      return {
        label: "Озвучить на Алисе",
        icon: "alice-smart-home/yandex",
        run: async ({ confirm }) => {
          const result = await data.speak(message.text);
          if (result.ok) {
            confirm();
            toast.success("Озвучено на Алисе");
          } else {
            toast.error(result.error ?? "Не удалось озвучить на Алисе");
          }
        },
      };
    },
    experimental_selectionItem: ({ selection, data }) => {
      if (!data.quasarConfigured || selection.text.trim() === "") return null;
      return {
        label: "Озвучить на Алисе",
        icon: "alice-smart-home/yandex",
        run: async () => {
          const result = await data.speak(selection.text);
          if (result.ok) {
            toast.success("Озвучено на Алисе");
          } else {
            toast.error(result.error ?? "Не удалось озвучить на Алисе");
          }
        },
      };
    },
  };

function rollbackThreadState(
  current: Record<string, ThreadNotifyState>,
  threadId: string,
  previous: ThreadNotifyState | undefined,
): Record<string, ThreadNotifyState> {
  const next = { ...current };
  if (previous === undefined) {
    delete next[threadId];
  } else {
    next[threadId] = previous;
  }
  return next;
}
