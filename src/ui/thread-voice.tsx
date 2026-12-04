import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { toast } from "sonner";
import {
  experimental_THREAD_ACTION_GROUPS,
  useBbNavigate,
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
  NotifyReplyMode,
  NotifySettings,
  ThreadNotifyState,
  ThreadNotifyStation,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";

const STATE_CHANGED = "state-changed";

type PickerListener = (threadId: string) => boolean;
const pickerListeners = new Set<PickerListener>();

export function requestOpenStationPicker(threadId: string): boolean {
  let handled = false;
  for (const listener of pickerListeners) {
    if (listener(threadId)) handled = true;
  }
  return handled;
}

export function shortStationLabel(station: ThreadNotifyStation): string {
  const base = station.roomName?.trim() || station.name.trim();
  return base.length > 18 ? `${base.slice(0, 17)}…` : base;
}

function sortStationsForPicker(
  stations: readonly ThreadNotifyStation[],
): ThreadNotifyStation[] {
  return [...stations].sort((left, right) => {
    if (left.online !== right.online) return left.online ? -1 : 1;
    return left.name.localeCompare(right.name, "ru");
  });
}

function stationRoomSuffix(station: ThreadNotifyStation): string {
  return station.roomName ? ` (${station.roomName})` : "";
}

function stationTitle(station: ThreadNotifyStation): string {
  return `Озвучка: ${station.name}${stationRoomSuffix(station)} — нажмите, чтобы выбрать Станцию`;
}

function headerDetail(
  enabled: boolean,
  station: ThreadNotifyStation | undefined,
): string {
  if (enabled && station !== undefined) {
    return `Озвучка ответов: ${station.name}${stationRoomSuffix(station)} — нажмите, чтобы сменить Станцию`;
  }
  if (enabled) {
    return "Озвучка ответов включена — нажмите, чтобы сменить Станцию";
  }
  if (station !== undefined) {
    return `Выбрать Станцию для треда (по умолчанию: ${station.name})`;
  }
  return "Выбрать Станцию Алисы для этого треда";
}

function replyModeClass(active: boolean): string {
  return active
    ? "min-w-0 truncate rounded px-1.5 py-1 text-center text-[11px] font-medium bg-background text-foreground shadow-sm"
    : "min-w-0 truncate rounded px-1.5 py-1 text-center text-[11px] text-muted-foreground hover:text-foreground";
}

const EMPTY_NOTIFY: NotifySettings = {
  stationId: "",
  onIdle: false,
  onFailed: false,
  onInteraction: false,
  scope: "selected",
  replyMode: "summary",
  llmBaseUrl: "",
  llmModel: "",
  llmConfigured: false,
};

const REPLY_MODE_LABELS: Record<NotifyReplyMode, string> = {
  summary: "Кратко",
  chunks: "Чанки",
  llm: "LLM",
  status: "Статус",
};

const REPLY_MODE_TITLES: Record<NotifyReplyMode, string> = {
  summary: "Обрезка до 100 символов (0 токенов)",
  chunks: "Несколько кусков по 100 символов, до ~280 (0 токенов)",
  llm: "LLM-выжимка в 1 фразу до 100 символов",
  status: "Только статус треда",
};

const REPLY_MODES: NotifyReplyMode[] = ["summary", "chunks", "llm", "status"];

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
  setReplyMode(mode: NotifyReplyMode): Promise<void>;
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

  const setReplyMode = useCallback(
    async (mode: NotifyReplyMode) => {
      const previous = notifyRef.current;
      setNotify({ ...previous, replyMode: mode });
      try {
        const response = await rpc.call("setNotifySettings", {
          replyMode: mode,
        });
        if (!response.ok) {
          setNotify(previous);
          toast.error("Не удалось переключить формат озвучки");
          return;
        }
        setNotify(response.notify);
      } catch (cause) {
        setNotify(previous);
        toast.error(
          cause instanceof Error
            ? cause.message
            : "Не удалось переключить формат озвучки",
        );
      }
    },
    [rpc],
  );

  return {
    quasarConfigured,
    notify,
    stations,
    states,
    pendingIds,
    toggleThread,
    updateThread,
    setReplyMode,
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
  const [open, setOpen] = useState(false);
  const portalScopeProps = usePortalScopeProps();

  useEffect(() => {
    if (threadId === null) return undefined;
    const listener: PickerListener = (targetThreadId) => {
      if (targetThreadId !== threadId) return false;
      setOpen(true);
      return true;
    };
    pickerListeners.add(listener);
    return () => {
      pickerListeners.delete(listener);
    };
  }, [threadId]);

  if (threadId === null || !data.quasarConfigured) return null;

  const state = data.states[threadId];
  const enabled = state?.enabled === true;
  const station =
    data.stations.find((candidate) => candidate.id === state?.stationId) ??
    data.stations.find((candidate) => candidate.id === data.notify.stationId);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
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
            enabled && station !== undefined
              ? stationTitle(station)
              : enabled
                ? "Озвучка на Алисе включена — нажмите, чтобы выбрать Станцию"
                : "Выбрать Станцию Алисы для этого треда"
          }
          disabled={data.pendingIds.has(threadId)}
        >
          <Icon name="alice-smart-home/yandex" className="size-4" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          {...portalScopeProps}
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={8}
          className="z-50 w-72 max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none"
        >
          <AliceStationPickerContent
            threadId={threadId}
            data={data}
            onClose={() => setOpen(false)}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type StationPickerOption =
  | {
      kind: "off";
      id: "off";
      label: string;
      description: string;
      selected: boolean;
    }
  | {
      kind: "station";
      id: string;
      station: ThreadNotifyStation;
      selected: boolean;
      isDefault: boolean;
    };

export function AliceStationPickerContent({
  threadId,
  data,
  onClose,
}: {
  threadId: string;
  data: ThreadNotifyData;
  onClose: () => void;
}) {
  const navigate = useBbNavigate();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const state = data.states[threadId];
  const enabled = state?.enabled === true;
  const activeStationId = enabled
    ? (state?.stationId ?? (data.notify.stationId || null))
    : null;
  const onlineStations = sortStationsForPicker(
    data.stations.filter((item) => item.online),
  );

  const options: StationPickerOption[] = [
    {
      kind: "off",
      id: "off",
      label: "Выкл",
      description: "Не озвучивать этот тред",
      selected: !enabled,
    },
    ...onlineStations.map((item) => ({
      kind: "station" as const,
      id: item.id,
      station: item,
      selected: enabled && activeStationId === item.id,
      isDefault: item.id === data.notify.stationId,
    })),
  ];

  const selectedIndex = options.findIndex((option) => option.selected);
  const [activeIndex, setActiveIndex] = useState(() =>
    selectedIndex < 0 ? 0 : selectedIndex,
  );

  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  useEffect(() => {
    setActiveIndex(selectedIndex < 0 ? 0 : selectedIndex);
  }, [selectedIndex]);

  const selectOption = async (option: StationPickerOption) => {
    onClose();
    if (option.kind === "off") {
      await data.updateThread(threadId, false);
    } else {
      await data.updateThread(threadId, true, option.station.id);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (options.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % options.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        (current) => (current - 1 + options.length) % options.length,
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const option = options[activeIndex % options.length];
      if (option !== undefined) void selectOption(option);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="flex flex-col gap-1.5 outline-none"
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon
            name="alice-smart-home/yandex"
            className="size-4 shrink-0 text-primary"
          />
          <span className="truncate text-xs font-medium">
            Озвучка этого треда
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="Настройки плагина"
            title="Настройки плагина"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => {
              onClose();
              navigate.experimental_toSettings();
            }}
          >
            <Icon name="Settings" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Закрыть"
            title="Закрыть"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => onClose()}
          >
            <Icon name="X" className="size-3.5" />
          </button>
        </div>
      </div>

      <div
        role="listbox"
        aria-label="Станция для озвучки треда"
        className="flex max-h-60 flex-col gap-0.5 overflow-y-auto"
      >
        {options.map((option, index) => (
          <button
            key={option.kind === "off" ? "off" : option.id}
            type="button"
            role="option"
            aria-selected={option.selected}
            data-active={index === activeIndex ? "true" : undefined}
            className={
              index === activeIndex
                ? "flex w-full items-center gap-2 rounded-md bg-muted px-2 py-1.5 text-left text-xs"
                : "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted/60"
            }
            onClick={() => void selectOption(option)}
          >
            {option.kind === "off" ? (
              <>
                <Icon
                  name="VolumeX"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{option.label}</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {option.description}
                  </span>
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {option.selected ? (
                    <Icon name="Check" className="size-3.5 text-primary" />
                  ) : null}
                </span>
              </>
            ) : (
              <>
                <Icon
                  name={option.station.online ? "Speaker" : "WifiOff"}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">
                    {option.station.name}
                  </span>
                  <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    {option.station.roomName ? (
                      <span className="truncate">
                        {option.station.roomName}
                      </span>
                    ) : null}
                    {option.isDefault ? (
                      <span className="shrink-0 rounded bg-muted px-1 text-[10px]">
                        по умолч.
                      </span>
                    ) : null}
                    {option.station.online ? null : (
                      <span className="shrink-0 text-[10px]">оффлайн</span>
                    )}
                  </span>
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {option.station.online ? (
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-emerald-500"
                    />
                  ) : null}
                  {option.selected ? (
                    <Icon name="Check" className="size-3.5 text-primary" />
                  ) : null}
                </span>
              </>
            )}
          </button>
        ))}
        {onlineStations.length === 0 ? (
          <p className="px-2 py-1 text-[11px] text-muted-foreground">
            Нет доступных онлайн-Станций
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 border-t border-border/60 pt-1.5">
        <span className="px-1 text-[11px] text-muted-foreground">
          Озвучивать
        </span>
        <div
          role="group"
          aria-label="Формат озвучки"
          className="grid w-full grid-cols-4 gap-0.5 rounded-md bg-muted/60 p-0.5"
        >
          {REPLY_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={data.notify.replyMode === mode}
              title={REPLY_MODE_TITLES[mode]}
              className={replyModeClass(data.notify.replyMode === mode)}
              onClick={() => void data.setReplyMode(mode)}
            >
              {REPLY_MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>
    </div>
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
        label: !enabled
          ? "Алиса"
          : station !== undefined
            ? `Алиса · ${shortStationLabel(station)}`
            : "Алиса: вкл",
        detail: headerDetail(enabled, station),
        icon: "alice-smart-home/yandex",
        run: () => {
          if (requestOpenStationPicker(thread.id)) return;
          return data.toggleThread(thread.id);
        },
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
        // Скрываем дефолтную Станцию из выбора, если она оффлайн.
        if (defaultStation === undefined || defaultStation.online) {
          items.push({
            id: "default",
            label: `По умолчанию (${defaultStation?.name ?? data.notify.stationId})`,
            selected: enabled && stateStationId === data.notify.stationId,
          });
        }
      }
      for (const station of data.stations.filter((item) => item.online)) {
        const label = station.roomName
          ? `${station.name} · ${station.roomName}`
          : station.name;
        items.push({
          id: `station:${station.id}`,
          label,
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
