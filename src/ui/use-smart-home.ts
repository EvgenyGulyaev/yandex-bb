import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../../server";
import type {
  Favorites,
  NotifySettings,
  SmartHomeSnapshot,
  SmartHomeStation,
} from "../shared/schema";
import { subscribeRefresh } from "./refresh-bus";

export const STATE_CHANGED = "state-changed";

const HEARTBEAT_INTERVAL_MS = 30_000;

export interface SmartHomeViewState {
  configured: boolean;
  snapshot: SmartHomeSnapshot | null;
  favorites: Favorites;
  pollIntervalSec: number;
  showOtherDevices: boolean;
  hideOfflineDevices: boolean;
  hideSensors: boolean;
  showGroups: boolean;
  quasarConfigured: boolean;
  realtimeConnected: boolean;
  stations: SmartHomeStation[];
  notify: NotifySettings;
  error: string | null;
}

const EMPTY_FAVORITES: Favorites = {
  deviceIds: [],
  groupIds: [],
  scenarioIds: [],
};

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

const INITIAL_STATE: SmartHomeViewState = {
  configured: false,
  snapshot: null,
  favorites: EMPTY_FAVORITES,
  pollIntervalSec: 15,
  showOtherDevices: true,
  hideOfflineDevices: true,
  hideSensors: true,
  showGroups: false,
  quasarConfigured: false,
  realtimeConnected: false,
  stations: [],
  notify: EMPTY_NOTIFY,
  error: null,
};

export function useSmartHome() {
  const rpc = useRpc<typeof rpcContract>();
  const [state, setState] = useState<SmartHomeViewState>(INITIAL_STATE);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStations = useCallback(async () => {
    try {
      const result = await rpc.call("getStations");
      if (!mountedRef.current) return;
      setState((previous) => ({
        ...previous,
        quasarConfigured: result.quasarConfigured,
        realtimeConnected: result.realtimeConnected,
        stations: result.stations,
        notify: result.notify,
      }));
    } catch {
      // Станции недоступны — панель устройств офф-API продолжает работать.
    }
  }, [rpc]);

  const load = useCallback(
    async (force: boolean, mode: "initial" | "silent" | "manual" = "silent") => {
      if (mode === "initial") setLoading(true);
      if (mode === "manual") setRefreshing(true);
      try {
        const result = await rpc.call("getSnapshot", force ? { force: true } : {});
        if (!mountedRef.current) return;
        setState((previous) => ({
          ...previous,
          configured: result.configured,
          snapshot: result.snapshot,
          favorites: result.favorites,
          pollIntervalSec: result.pollIntervalSec,
          showOtherDevices: result.showOtherDevices,
          hideOfflineDevices: result.hideOfflineDevices,
          hideSensors: result.hideSensors,
          showGroups: result.showGroups,
          error: result.error,
        }));
        void loadStations();
      } catch (cause) {
        if (!mountedRef.current) return;
        setState((previous) => ({
          ...previous,
          error: cause instanceof Error ? cause.message : String(cause),
        }));
      } finally {
        if (!mountedRef.current) return;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [rpc, loadStations],
  );

  useEffect(() => {
    void load(false, "initial");
  }, [load]);

  useRealtime(STATE_CHANGED, () => {
    void load(false, "silent");
  });

  useEffect(() => {
    const intervalSec = state.pollIntervalSec;
    if (intervalSec <= 0) return;
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void load(false, "silent");
      }
    }, intervalSec * 1000);
    return () => clearInterval(timer);
  }, [state.pollIntervalSec, load]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const heartbeat = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const result = await rpc.call("panelHeartbeat");
        if (!mountedRef.current) return;
        setState((previous) =>
          previous.realtimeConnected === result.realtimeConnected
            ? previous
            : { ...previous, realtimeConnected: result.realtimeConnected },
        );
      } catch {
        // Heartbeat — лучшая попытка; ошибки не влияют на панель.
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load(false, "silent");
        void heartbeat();
      }
    };
    void heartbeat();
    const timer = setInterval(() => {
      void heartbeat();
    }, HEARTBEAT_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [rpc, load]);

  const refresh = useCallback(async () => {
    await load(true, "manual");
  }, [load]);

  const retry = useCallback(async () => {
    await load(true, "silent");
  }, [load]);

  const refreshSilent = useCallback(async () => {
    await load(false, "silent");
  }, [load]);

  useEffect(() => subscribeRefresh(() => void load(true, "manual")), [load]);

  const toggleFavorite = useCallback(
    async (kind: "device" | "group" | "scenario", id: string) => {
      const result = await rpc.call("toggleFavorite", { kind, id });
      if (mountedRef.current) {
        setState((previous) => ({ ...previous, favorites: result.favorites }));
      }
      return result.favorites;
    },
    [rpc],
  );

  return {
    rpc,
    state,
    loading,
    refreshing,
    refresh,
    retry,
    refreshSilent,
    toggleFavorite,
  };
}
