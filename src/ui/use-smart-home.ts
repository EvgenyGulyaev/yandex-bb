import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../../server";
import type { Favorites, SmartHomeSnapshot } from "../shared/schema";
import { subscribeRefresh } from "./refresh-bus";

export const STATE_CHANGED = "state-changed";

export interface SmartHomeViewState {
  configured: boolean;
  snapshot: SmartHomeSnapshot | null;
  favorites: Favorites;
  pollIntervalSec: number;
  showOtherDevices: boolean;
  hideOfflineDevices: boolean;
  hideSensors: boolean;
  error: string | null;
}

const EMPTY_FAVORITES: Favorites = {
  deviceIds: [],
  groupIds: [],
  scenarioIds: [],
};

const INITIAL_STATE: SmartHomeViewState = {
  configured: false,
  snapshot: null,
  favorites: EMPTY_FAVORITES,
  pollIntervalSec: 15,
  showOtherDevices: true,
  hideOfflineDevices: true,
  hideSensors: true,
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

  const load = useCallback(
    async (force: boolean, mode: "initial" | "silent" | "manual" = "silent") => {
      if (mode === "initial") setLoading(true);
      if (mode === "manual") setRefreshing(true);
      try {
        const result = await rpc.call("getSnapshot", force ? { force: true } : {});
        if (!mountedRef.current) return;
        setState({
          configured: result.configured,
          snapshot: result.snapshot,
          favorites: result.favorites,
          pollIntervalSec: result.pollIntervalSec,
          showOtherDevices: result.showOtherDevices,
          hideOfflineDevices: result.hideOfflineDevices,
          hideSensors: result.hideSensors,
          error: result.error,
        });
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
    [rpc],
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
    const onVisibility = () => {
      if (document.visibilityState === "visible") void load(false, "silent");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [load]);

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
