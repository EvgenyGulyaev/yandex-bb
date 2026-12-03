import { useEffect, useMemo, useState } from "react";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { experimental_usePluginId, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  DeviceCategory,
  SmartHomeAction,
  SmartHomeCapability,
  SmartHomeDevice,
  SmartHomeStation,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  capabilityOf,
  groupCapabilities,
  isCapabilitiesActive,
  isInternalHelperScenario,
  isOfflineDevice,
  isSensorDevice,
  primaryHouseholdId,
} from "./format";
import { CollapsibleSection, useCollapsedSections } from "./CollapsibleSection";
import { OAuthGuide } from "./OAuthSetupCard";
import { ScenarioGrid } from "./ScenarioGrid";
import { DeviceCard, PowerToggle } from "./DeviceCard";
import { GroupCard } from "./GroupCard";
import { StationCard } from "./StationCard";
import { useSmartHome } from "./use-smart-home";

type RoomFilter = string | "all" | "favorites" | "no-room";
type CategoryFilter = "all" | "light" | "socket" | "other";
type StateFilter = "all" | "active" | "inactive";

const CATEGORY_FILTERS: Array<{ id: CategoryFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "light", label: "Свет" },
  { id: "socket", label: "Розетки" },
  { id: "other", label: "Прочие" },
];

const STATE_FILTERS: Array<{ id: StateFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "active", label: "Активные" },
  { id: "inactive", label: "Неактивные" },
];

const SCENARIOS_SECTION = "scenarios";
const GROUPS_SECTION = "groups";
const STATIONS_SECTION = "stations";
const DEVICES_SECTION = "devices";
const READONLY_SECTION = "readonly";

function roomSectionKey(roomId: string | null): string {
  return `room:${roomId ?? "none"}`;
}

function isReadonlyDevice(device: SmartHomeDevice): boolean {
  return (
    device.capabilities.length === 0 &&
    !device.properties.some((property) => property.value !== null)
  );
}

function stationRoomLabel(
  station: SmartHomeStation,
  roomDisplayNameById: Map<string, string>,
): string | null {
  return (
    (station.roomId === null
      ? null
      : (roomDisplayNameById.get(station.roomId) ?? null)) ??
    station.roomName ??
    null
  );
}

function readHousehold(storageKey: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function writeHousehold(storageKey: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, value);
  } catch {
    // Best-effort persistence.
  }
}

export function SmartHomePage(_props: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  const pluginId = experimental_usePluginId();
  const householdStorageKey = `${pluginId}:household`;
  const { rpc, state, loading, retry, refreshSilent, toggleFavorite } = useSmartHome();
  const { isCollapsed, toggle, setCollapsedKeys } = useCollapsedSections();
  const [roomFilter, setRoomFilter] = useState<RoomFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [householdFilter, setHouseholdFilter] = useState<string | null>(() =>
    readHousehold(householdStorageKey),
  );
  const [offlineOverride, setOfflineOverride] = useState<boolean | null>(null);
  const [readonlyExpanded, setReadonlyExpanded] = useState(false);
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(() => new Set());

  const searching = search.trim() !== "";
  const showOffline = offlineOverride ?? !state.hideOfflineDevices;

  useEffect(() => {
    setSearchCollapsed(new Set());
  }, [search]);

  const snapshot = state.snapshot;
  const favorites = state.favorites;

  const effectiveHouseholdFilter = useMemo(() => {
    if (householdFilter !== null) {
      if (
        householdFilter === "all" ||
        (snapshot?.households.some(
          (household) => household.id === householdFilter,
        ) ??
          false)
      ) {
        return householdFilter;
      }
    }
    return snapshot === null ? "all" : primaryHouseholdId(snapshot);
  }, [householdFilter, snapshot]);

  useEffect(() => {
    setOfflineOverride(null);
  }, [state.hideOfflineDevices, effectiveHouseholdFilter]);

  const executeDevice = async (deviceId: string, actions: SmartHomeAction[]) => {
    const result = await rpc.call("deviceAction", { deviceId, actions });
    if (result.ok) void refreshSilent();
    return result;
  };

  const executeGroup = async (groupId: string, actions: SmartHomeAction[]) => {
    const result = await rpc.call("groupAction", { groupId, actions });
    if (result.ok) void refreshSilent();
    return result;
  };

  const executeBatch = async (deviceIds: string[], actions: SmartHomeAction[]) => {
    const result = await rpc.call("batchDeviceAction", { deviceIds, actions });
    if (result.ok) void refreshSilent();
    return result;
  };

  const toggleRoom = async (
    roomId: string,
    roomName: string,
    deviceIds: string[],
    turnOn: boolean,
  ): Promise<void> => {
    if (pendingRoomId !== null) return;
    setPendingRoomId(roomId);
    try {
      const result = await executeBatch(deviceIds, [{ kind: "on_off", on: turnOn }]);
      if (!result.ok) {
        toast.error(result.error ?? `Не удалось переключить «${roomName}».`);
      }
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Не удалось выполнить команду.",
      );
    } finally {
      setPendingRoomId(null);
    }
  };

  const runScenario = async (scenarioId: string) => {
    const result = await rpc.call("runScenario", { scenarioId });
    if (result.ok) void refreshSilent();
    return result;
  };

  const favorite = (kind: "device" | "group" | "scenario", id: string) => {
    toggleFavorite(kind, id).catch((cause: unknown) => {
      toast.error(cause instanceof Error ? cause.message : "Не удалось изменить избранное");
    });
  };

  const favoriteSets = useMemo(
    () => ({
      devices: new Set(favorites.deviceIds),
      groups: new Set(favorites.groupIds),
      scenarios: new Set(favorites.scenarioIds),
    }),
    [favorites],
  );

  const roomDisplayNameById = useMemo(() => {
    const rooms = snapshot?.rooms ?? [];
    const households = snapshot?.households ?? [];
    const householdNames = new Map(
      households.map((household) => [household.id, household.name]),
    );
    const nameCounts = new Map<string, number>();
    for (const room of rooms) {
      nameCounts.set(room.name, (nameCounts.get(room.name) ?? 0) + 1);
    }
    const map = new Map<string, string>();
    for (const room of rooms) {
      const duplicated = (nameCounts.get(room.name) ?? 0) > 1;
      const householdName =
        room.householdId === null
          ? null
          : householdNames.get(room.householdId) ?? null;
      map.set(
        room.id,
        effectiveHouseholdFilter === "all" && duplicated && householdName !== null
          ? `${room.name} · ${householdName}`
          : room.name,
      );
    }
    return map;
  }, [snapshot, effectiveHouseholdFilter]);

  const scopedDevices = useMemo(() => {
    const devices = snapshot?.devices ?? [];
    return devices.filter((device) => {
      if (state.hideSensors && isSensorDevice(device)) return false;
      if (!state.showOtherDevices && device.category === "other") return false;
      if (
        effectiveHouseholdFilter !== "all" &&
        device.householdId !== effectiveHouseholdFilter
      ) {
        return false;
      }
      return true;
    });
  }, [
    snapshot,
    state.showOtherDevices,
    state.hideSensors,
    effectiveHouseholdFilter,
  ]);

  const visibleScopedDevices = useMemo(
    () =>
      scopedDevices.filter(
        (device) => showOffline || !isOfflineDevice(device),
      ),
    [scopedDevices, showOffline],
  );

  const stationIds = useMemo(
    () => new Set(state.stations.map((station) => station.id)),
    [state.stations],
  );

  const term = search.trim().toLowerCase();
  const matchesSearch = (name: string): boolean =>
    term === "" || name.toLowerCase().includes(term);

  const matchesRoom = (device: SmartHomeDevice): boolean => {
    if (roomFilter === "favorites") return favoriteSets.devices.has(device.id);
    if (roomFilter === "no-room") return device.roomId === null;
    if (roomFilter !== "all") return device.roomId === roomFilter;
    return true;
  };

  const stateCountDevices = useMemo(
    () =>
      visibleScopedDevices.filter(
        (device) =>
          !isReadonlyDevice(device) &&
          matchesSearch(device.name) &&
          matchesCategory(device, categoryFilter) &&
          matchesRoom(device),
      ),
    [
      visibleScopedDevices,
      term,
      categoryFilter,
      roomFilter,
      favoriteSets,
    ],
  );

  const deviceStateCounts = useMemo(() => {
    let active = 0;
    for (const device of stateCountDevices) {
      if (isCapabilitiesActive(device.capabilities)) active += 1;
    }
    return { active, inactive: stateCountDevices.length - active };
  }, [stateCountDevices]);

  const filteredDevices = useMemo(
    () =>
      stateCountDevices.filter((device) =>
        matchesStateFilter(device.capabilities, stateFilter),
      ),
    [stateCountDevices, stateFilter],
  );

  const readonlyDevices = useMemo(
    () =>
      visibleScopedDevices.filter(
        (device) =>
          !(state.quasarConfigured && stationIds.has(device.id)) &&
          isReadonlyDevice(device) &&
          matchesSearch(device.name) &&
          matchesCategory(device, categoryFilter) &&
          matchesStateFilter(device.capabilities, stateFilter) &&
          matchesRoom(device),
      ),
    [
      visibleScopedDevices,
      state.quasarConfigured,
      stationIds,
      term,
      categoryFilter,
      stateFilter,
      roomFilter,
      favoriteSets,
    ],
  );

  const roomActiveCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const device of visibleScopedDevices) {
      if (device.roomId === null) continue;
      if (!isCapabilitiesActive(device.capabilities)) continue;
      counts.set(device.roomId, (counts.get(device.roomId) ?? 0) + 1);
    }
    return counts;
  }, [visibleScopedDevices]);

  const roomMasterInfo = useMemo(() => {
    const map = new Map<string, { deviceIds: string[]; activeCount: number }>();
    for (const device of scopedDevices) {
      if (device.roomId === null || isOfflineDevice(device)) continue;
      const entry = map.get(device.roomId) ?? { deviceIds: [], activeCount: 0 };
      if (
        !isReadonlyDevice(device) &&
        capabilityOf(device.capabilities, "on_off") !== undefined
      ) {
        entry.deviceIds.push(device.id);
      }
      if (isCapabilitiesActive(device.capabilities)) entry.activeCount += 1;
      map.set(device.roomId, entry);
    }
    return map;
  }, [scopedDevices]);

  const groupedByRoom = useMemo(() => {
    const groups = new Map<string, SmartHomeDevice[]>();
    for (const device of filteredDevices) {
      const key = device.roomId ?? "";
      const list = groups.get(key);
      if (list === undefined) groups.set(key, [device]);
      else list.push(device);
    }
    return [...groups.entries()]
      .map(([roomId, devices]) => ({
        roomId: roomId === "" ? null : roomId,
        name:
          roomId === ""
            ? "Без комнаты"
            : roomDisplayNameById.get(roomId) ?? "Без комнаты",
        devices,
      }))
      .sort((left, right) => left.name.localeCompare(right.name, "ru"));
  }, [filteredDevices, roomDisplayNameById]);

  const filteredGroups = useMemo(() => {
    if (!state.showGroups) return [];
    const groups = snapshot?.groups ?? [];
    if (groups.length === 0) return [];
    const roomDeviceIds =
      roomFilter === "all" || roomFilter === "favorites" || roomFilter === "no-room"
        ? null
        : new Set(
            (snapshot?.devices ?? [])
              .filter((device) => device.roomId === roomFilter)
              .map((device) => device.id),
          );
    return groups.filter((group) => {
      if (
        effectiveHouseholdFilter !== "all" &&
        group.householdId !== effectiveHouseholdFilter
      ) {
        return false;
      }
      if (roomFilter === "favorites" && !favoriteSets.groups.has(group.id)) {
        return false;
      }
      if (
        roomDeviceIds !== null &&
        !group.deviceIds.some((deviceId) => roomDeviceIds.has(deviceId))
      ) {
        return false;
      }
      if (!matchesSearch(group.name)) return false;
      if (
        !matchesStateFilter(
          groupCapabilities(group, snapshot?.devices ?? []),
          stateFilter,
        )
      ) {
        return false;
      }
      if (categoryFilter === "all") return true;
      if (categoryFilter === "other") return group.category === "other";
      return matchesCategoryId(group.category, categoryFilter);
    });
  }, [
    snapshot,
    state.showGroups,
    term,
    categoryFilter,
    stateFilter,
    effectiveHouseholdFilter,
    roomFilter,
    favoriteSets,
  ]);

  const filteredScenarios = useMemo(() => {
    const scenarios = snapshot?.scenarios ?? [];
    return scenarios.filter((scenario) => {
      if (isInternalHelperScenario(scenario)) return false;
      if (roomFilter === "favorites" && !favoriteSets.scenarios.has(scenario.id)) {
        return false;
      }
      if (!matchesSearch(scenario.name)) return false;
      return true;
    });
  }, [snapshot, term, roomFilter, favoriteSets]);

  const filteredStations = useMemo(() => {
    if (!state.quasarConfigured) return [];
    return state.stations.filter((station) => {
      if (
        effectiveHouseholdFilter !== "all" &&
        station.householdId !== effectiveHouseholdFilter
      ) {
        return false;
      }
      if (roomFilter === "favorites") return false;
      if (roomFilter === "no-room") {
        if (station.roomId !== null) return false;
      } else if (roomFilter !== "all" && station.roomId !== roomFilter) {
        return false;
      }
      if (!matchesSearch(station.name)) {
        const roomLabel = stationRoomLabel(station, roomDisplayNameById);
        if (roomLabel === null || !matchesSearch(roomLabel)) return false;
      }
      return true;
    });
  }, [
    state.quasarConfigured,
    state.stations,
    effectiveHouseholdFilter,
    roomFilter,
    term,
    roomDisplayNameById,
  ]);

  const playingStations = filteredStations.filter(
    (station) => station.player.playing,
  ).length;

  const visibleRooms = useMemo(() => {
    const rooms = snapshot?.rooms ?? [];
    const roomIdsWithDevices = new Set<string>();
    for (const device of visibleScopedDevices) {
      if (device.roomId === null || isReadonlyDevice(device)) continue;
      if (!matchesSearch(device.name)) continue;
      if (!matchesCategory(device, categoryFilter)) continue;
      roomIdsWithDevices.add(device.roomId);
    }
    return rooms
      .filter(
        (room) =>
          (effectiveHouseholdFilter === "all" ||
            room.householdId === effectiveHouseholdFilter) &&
          roomIdsWithDevices.has(room.id),
      )
      .map((room) => ({
        id: room.id,
        name: roomDisplayNameById.get(room.id) ?? room.name,
      }))
      .sort((left, right) => left.name.localeCompare(right.name, "ru"));
  }, [
    snapshot,
    visibleScopedDevices,
    effectiveHouseholdFilter,
    roomDisplayNameById,
    term,
    categoryFilter,
  ]);

  const hasNoRoom = visibleScopedDevices.some(
    (device) => !isReadonlyDevice(device) && device.roomId === null,
  );

  const visibleSectionKeys = useMemo(() => {
    const keys: string[] = [];
    if (filteredScenarios.length > 0) keys.push(SCENARIOS_SECTION);
    if (filteredStations.length > 0) keys.push(STATIONS_SECTION);
    if (filteredDevices.length > 0) {
      if (roomFilter === "all") {
        keys.push(...groupedByRoom.map((group) => roomSectionKey(group.roomId)));
      } else {
        keys.push(DEVICES_SECTION);
      }
    }
    if (filteredGroups.length > 0) keys.push(GROUPS_SECTION);
    if (readonlyDevices.length > 0) keys.push(READONLY_SECTION);
    return keys;
  }, [
    filteredScenarios,
    filteredGroups,
    filteredStations,
    filteredDevices,
    groupedByRoom,
    roomFilter,
    readonlyDevices,
  ]);

  const sectionCollapsed = (key: string): boolean => {
    if (key === READONLY_SECTION) {
      return searching ? false : !readonlyExpanded;
    }
    return searching ? searchCollapsed.has(key) : isCollapsed(key);
  };

  const toggleSection = (key: string): void => {
    if (key === READONLY_SECTION) {
      setReadonlyExpanded((previous) => !previous);
      return;
    }
    if (searching) {
      setSearchCollapsed((previous) => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      return;
    }
    toggle(key);
  };

  const allSectionsCollapsed =
    visibleSectionKeys.length > 0 &&
    visibleSectionKeys.every((key) => sectionCollapsed(key));

  const toggleAllSections = (): void => {
    if (allSectionsCollapsed) {
      if (searching) setSearchCollapsed(new Set());
      else setCollapsedKeys(visibleSectionKeys, false);
      setReadonlyExpanded(true);
      return;
    }
    if (searching) setSearchCollapsed(new Set(visibleSectionKeys));
    else setCollapsedKeys(visibleSectionKeys, true);
    setReadonlyExpanded(false);
  };

  const showOAuthOnly = !loading && !state.configured;
  const rooms = snapshot?.rooms ?? [];
  const multiHousehold = (snapshot?.households.length ?? 0) > 1;

  const changeHousehold = (next: string): void => {
    setHouseholdFilter(next);
    writeHousehold(householdStorageKey, next);
    if (
      next !== "all" &&
      roomFilter !== "all" &&
      roomFilter !== "favorites" &&
      roomFilter !== "no-room"
    ) {
      const room = rooms.find((candidate) => candidate.id === roomFilter);
      if (room === undefined || room.householdId !== next) setRoomFilter("all");
    }
  };

  const activeDeviceCount = filteredDevices.filter((device) =>
    isCapabilitiesActive(device.capabilities),
  ).length;
  const activeGroupCount = filteredGroups.filter((group) =>
    isCapabilitiesActive(groupCapabilities(group, snapshot?.devices ?? [])),
  ).length;
  const activeScenarioCount = filteredScenarios.filter(
    (scenario) => scenario.isActive,
  ).length;

  const offlineCount = scopedDevices.filter(isOfflineDevice).length;
  const lightOnCount = scopedDevices.filter(
    (device) =>
      device.category === "light" &&
      !isOfflineDevice(device) &&
      isCapabilitiesActive(device.capabilities),
  ).length;
  const socketOnCount = scopedDevices.filter(
    (device) =>
      (device.category === "socket" || device.category === "switch") &&
      !isOfflineDevice(device) &&
      isCapabilitiesActive(device.capabilities),
  ).length;
  const lightChipActive = categoryFilter === "light" && stateFilter === "active";
  const socketChipActive =
    categoryFilter === "socket" && stateFilter === "active";

  const favoritesEmpty =
    roomFilter === "favorites" &&
    filteredDevices.length === 0 &&
    filteredGroups.length === 0 &&
    filteredScenarios.length === 0 &&
    readonlyDevices.length === 0;

  const hasVisibleDevices =
    filteredDevices.length +
      readonlyDevices.length +
      filteredStations.length +
      filteredGroups.length >
    0;

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
        <Icon name="Loader2" className="mr-2 size-4 animate-spin" />
        Загружаем устройства…
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto box-border flex w-full max-w-5xl flex-col gap-4 px-4 pb-6 pt-3 md:px-5 md:pt-4">
        {showOAuthOnly ? (
          <OAuthGuide onOpenSettings={() => navigate.experimental_toSettings()} />
        ) : (
          <>
            {state.error === null ? null : (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <span className="min-w-0 flex-1">{state.error}</span>
                <Button size="sm" variant="outline" onClick={() => void retry()}>
                  <Icon name="RefreshCw" className="size-4" />
                  Повторить
                </Button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {state.realtimeConnected ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/[0.07] px-2.5 py-1 text-xs text-emerald-700 dark:text-emerald-200" title="Подключён Quasar WebSocket: изменения состояния приходят мгновенно">
                  <span
                    aria-hidden
                    className="size-2 rounded-full bg-emerald-500"
                  />
                  Realtime
                </span>
              ) : null}
              {multiHousehold ? (
                <>
                  <Icon name="Building2" className="size-3.5 text-muted-foreground" />
                  <HouseholdChip
                    label="Все дома"
                    active={effectiveHouseholdFilter === "all"}
                    onClick={() => changeHousehold("all")}
                  />
                  {(snapshot?.households ?? []).map((household) => (
                    <HouseholdChip
                      key={household.id}
                      label={household.name}
                      active={effectiveHouseholdFilter === household.id}
                      onClick={() => changeHousehold(household.id)}
                    />
                  ))}
                  <span aria-hidden className="hidden h-4 w-px bg-border sm:block" />
                </>
              ) : null}
              {lightOnCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={lightChipActive}
                  title="Показать только включённый свет (повторный клик сбрасывает фильтр)"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    lightChipActive
                      ? "border-amber-500/60 bg-amber-500/20 text-amber-700 dark:text-amber-200"
                      : "border-amber-500/35 bg-amber-500/[0.07] text-amber-700 hover:bg-amber-500/15 dark:text-amber-200",
                  )}
                  onClick={() => {
                    if (lightChipActive) {
                      setCategoryFilter("all");
                      setStateFilter("all");
                    } else {
                      setCategoryFilter("light");
                      setStateFilter("active");
                    }
                  }}
                >
                  <Icon name="Lightbulb" className="size-3.5" />
                  Свет: {lightOnCount} вкл
                </button>
              ) : null}
              {socketOnCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={socketChipActive}
                  title="Показать только включённые розетки и реле (повторный клик сбрасывает фильтр)"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    socketChipActive
                      ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200"
                      : "border-emerald-500/35 bg-emerald-500/[0.06] text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-200",
                  )}
                  onClick={() => {
                    if (socketChipActive) {
                      setCategoryFilter("all");
                      setStateFilter("all");
                    } else {
                      setCategoryFilter("socket");
                      setStateFilter("active");
                    }
                  }}
                >
                  <Icon name="Plug" className="size-3.5" />
                  Розетки: {socketOnCount} вкл
                </button>
              ) : null}
              {offlineCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={showOffline}
                  title={
                    showOffline
                      ? "Скрыть устройства не в сети"
                      : "Показать скрытые оффлайн-устройства"
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    showOffline
                      ? "border-border bg-state-hover text-foreground"
                      : "border-dashed border-border text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setOfflineOverride(!showOffline)}
                >
                  <Icon name="WifiOff" className="size-3.5" />
                  Оффлайн: {offlineCount} ({showOffline ? "показаны" : "скрыты"})
                </button>
              ) : null}
            </div>

            <div className="flex flex-col gap-2 rounded-2xl border border-border/70 bg-card/40 p-2">
              <RoomTabs
                rooms={visibleRooms}
                activeCounts={roomActiveCounts}
                hasNoRoom={hasNoRoom}
                value={roomFilter}
                onChange={setRoomFilter}
              />
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1" role="group" aria-label="Категории">
                  {CATEGORY_FILTERS.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      aria-pressed={categoryFilter === filter.id}
                      className={cn(
                        "rounded-md border px-2 py-1 text-xs transition-colors",
                        categoryFilter === filter.id
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => setCategoryFilter(filter.id)}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
                <span aria-hidden className="hidden h-4 w-px bg-border sm:block" />
                <div className="flex flex-wrap gap-1" role="group" aria-label="Состояние">
                  {STATE_FILTERS.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      aria-pressed={stateFilter === filter.id}
                      className={cn(
                        "rounded-md border px-2 py-1 text-xs transition-colors",
                        stateFilter === filter.id
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => setStateFilter(filter.id)}
                    >
                      {stateFilterLabel(filter, deviceStateCounts)}
                    </button>
                  ))}
                </div>
                <span aria-hidden className="hidden h-4 w-px bg-border sm:block" />
                <div className="relative min-w-40 flex-1">
                  <Icon
                    name="Search"
                    className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    value={search}
                    placeholder="Поиск устройств"
                    aria-label="Поиск устройств"
                    className="h-8 pl-7 pr-7 text-xs"
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  {search === "" ? null : (
                    <button
                      type="button"
                      aria-label="Очистить поиск"
                      title="Очистить поиск"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                      onClick={() => setSearch("")}
                    >
                      <Icon name="X" className="size-3.5" />
                    </button>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                  title={
                    allSectionsCollapsed
                      ? "Развернуть все секции"
                      : "Свернуть все секции"
                  }
                  onClick={toggleAllSections}
                >
                  <Icon
                    name={allSectionsCollapsed ? "ChevronsUpDown" : "ChevronsDownUp"}
                    className="size-3.5"
                  />
                  {allSectionsCollapsed ? "Развернуть всё" : "Свернуть всё"}
                </Button>
              </div>
            </div>

            {filteredScenarios.length > 0 ? (
              <CollapsibleSection
                sectionKey={SCENARIOS_SECTION}
                title="Сценарии"
                count={filteredScenarios.length}
                activeCount={activeScenarioCount}
                collapsed={sectionCollapsed(SCENARIOS_SECTION)}
                onToggle={() => toggleSection(SCENARIOS_SECTION)}
              >
                <ScenarioGrid
                  scenarios={filteredScenarios}
                  favorites={favorites.scenarioIds}
                  onToggleFavorite={(id) => favorite("scenario", id)}
                  execute={runScenario}
                />
              </CollapsibleSection>
            ) : null}

            {filteredStations.length > 0 ? (
              <CollapsibleSection
                sectionKey={STATIONS_SECTION}
                title="Станции"
                count={filteredStations.length}
                activeCount={playingStations}
                collapsed={sectionCollapsed(STATIONS_SECTION)}
                onToggle={() => toggleSection(STATIONS_SECTION)}
              >
                <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
                  {filteredStations.map((station) => (
                    <StationCard
                      key={station.id}
                      station={station}
                      roomLabel={stationRoomLabel(
                        station,
                        roomDisplayNameById,
                      )}
                      onPlayer={(action, volume) =>
                        rpc.call(
                          "stationPlayer",
                          volume === undefined
                            ? { deviceId: station.id, action }
                            : { deviceId: station.id, action, volume },
                        )
                      }
                      onSay={(text) =>
                        rpc.call("stationSay", {
                          deviceId: station.id,
                          text,
                        })
                      }
                      onCommand={(text) =>
                        rpc.call("stationCommand", {
                          deviceId: station.id,
                          text,
                        })
                      }
                    />
                  ))}
                </div>
              </CollapsibleSection>
            ) : null}

            {favoritesEmpty ? (
              <FavoritesEmptyState />
            ) : !hasVisibleDevices ? (
              roomFilter === "favorites" ? null : (
                <EmptyState
                  hasDevices={(snapshot?.devices.length ?? 0) > 0}
                  onReset={() => {
                    setRoomFilter("all");
                    setCategoryFilter("all");
                    setStateFilter("all");
                    setSearch("");
                  }}
                />
              )
            ) : (
              <>
                {filteredDevices.length === 0 ? null : roomFilter === "all" ? (
                  <div className="flex flex-col gap-3">
                    {groupedByRoom.map((group) => {
                      const master =
                        group.roomId === null
                          ? undefined
                          : roomMasterInfo.get(group.roomId);
                      const trailing =
                        master !== undefined && master.deviceIds.length > 0 ? (
                          <PowerToggle
                            label={
                              master.activeCount > 0
                                ? `Выключить всё в «${group.name}»`
                                : `Включить всё в «${group.name}»`
                            }
                            on={master.activeCount > 0}
                            pending={pendingRoomId === group.roomId}
                            tone="primary"
                            onToggle={() => {
                              if (group.roomId === null) return;
                              void toggleRoom(
                                group.roomId,
                                group.name,
                                master.deviceIds,
                                master.activeCount === 0,
                              );
                            }}
                          />
                        ) : undefined;
                      return (
                        <CollapsibleSection
                          key={group.roomId ?? "none"}
                          sectionKey={roomSectionKey(group.roomId)}
                          title={group.name}
                          count={group.devices.length}
                          activeCount={
                            group.devices.filter((device) =>
                              isCapabilitiesActive(device.capabilities),
                            ).length
                          }
                          collapsed={sectionCollapsed(roomSectionKey(group.roomId))}
                          onToggle={() => toggleSection(roomSectionKey(group.roomId))}
                          trailing={trailing}
                        >
                          <DeviceGrid
                            devices={group.devices}
                            favoriteDevices={favoriteSets.devices}
                            onToggleFavorite={(id) => favorite("device", id)}
                            execute={executeDevice}
                          />
                        </CollapsibleSection>
                      );
                    })}
                  </div>
                ) : (
                  <CollapsibleSection
                    sectionKey={DEVICES_SECTION}
                    title="Устройства"
                    count={filteredDevices.length}
                    activeCount={activeDeviceCount}
                    collapsed={sectionCollapsed(DEVICES_SECTION)}
                    onToggle={() => toggleSection(DEVICES_SECTION)}
                  >
                    <DeviceGrid
                      devices={filteredDevices}
                      favoriteDevices={favoriteSets.devices}
                      onToggleFavorite={(id) => favorite("device", id)}
                      execute={executeDevice}
                    />
                  </CollapsibleSection>
                )}

                {filteredGroups.length > 0 ? (
                  <CollapsibleSection
                    sectionKey={GROUPS_SECTION}
                    title="Группы"
                    count={filteredGroups.length}
                    activeCount={activeGroupCount}
                    collapsed={sectionCollapsed(GROUPS_SECTION)}
                    onToggle={() => toggleSection(GROUPS_SECTION)}
                  >
                    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {filteredGroups.map((group) => (
                        <GroupCard
                          key={group.id}
                          group={group}
                          devices={snapshot?.devices ?? []}
                          favorite={favoriteSets.groups.has(group.id)}
                          onToggleFavorite={() => favorite("group", group.id)}
                          execute={(actions) => executeGroup(group.id, actions)}
                        />
                      ))}
                    </div>
                  </CollapsibleSection>
                ) : null}

                {readonlyDevices.length === 0 ? null : (
                  <CollapsibleSection
                    sectionKey={READONLY_SECTION}
                    title="Без управления"
                    count={readonlyDevices.length}
                    collapsed={sectionCollapsed(READONLY_SECTION)}
                    onToggle={() => toggleSection(READONLY_SECTION)}
                  >
                    <DeviceGrid
                      devices={readonlyDevices}
                      favoriteDevices={favoriteSets.devices}
                      onToggleFavorite={(id) => favorite("device", id)}
                      execute={executeDevice}
                    />
                  </CollapsibleSection>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function DeviceGrid({
  devices,
  favoriteDevices,
  onToggleFavorite,
  execute,
}: {
  devices: SmartHomeDevice[];
  favoriteDevices: Set<string>;
  onToggleFavorite(id: string): void;
  execute(
    deviceId: string,
    actions: SmartHomeAction[],
  ): Promise<{ ok: boolean; error?: string }>;
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {devices.map((device) => (
        <DeviceCard
          key={device.id}
          device={device}
          favorite={favoriteDevices.has(device.id)}
          onToggleFavorite={() => onToggleFavorite(device.id)}
          execute={(actions) => execute(device.id, actions)}
        />
      ))}
    </div>
  );
}

function RoomTabs({
  rooms,
  activeCounts,
  hasNoRoom,
  value,
  onChange,
}: {
  rooms: Array<{ id: string; name: string }>;
  activeCounts: Map<string, number>;
  hasNoRoom: boolean;
  value: RoomFilter;
  onChange(value: RoomFilter): void;
}) {
  const tabs: Array<{ id: RoomFilter; label: string }> = [
    { id: "all", label: "Все" },
    { id: "favorites", label: "Избранное" },
    ...rooms.map((room) => ({ id: room.id, label: room.name })),
  ];
  if (hasNoRoom) tabs.push({ id: "no-room", label: "Без комнаты" });

  return (
    <div className="flex flex-wrap gap-1 overflow-x-auto">
      {tabs.map((tab) => {
        const activeCount = activeCounts.get(tab.id) ?? 0;
        return (
          <button
            key={tab.id}
            type="button"
            aria-pressed={value === tab.id}
            title={
              activeCount > 0
                ? `${tab.label} · включено ${activeCount}`
                : tab.label
            }
            className={cn(
              "inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs transition-colors",
              value === tab.id
                ? "bg-state-active text-foreground"
                : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
            )}
            onClick={() => onChange(tab.id)}
          >
            <span>{tab.label}</span>
            {activeCount > 0 ? (
              <span className="rounded-full bg-primary/15 px-1.5 text-[10px] font-medium tabular-nums text-primary">
                {activeCount}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function HouseholdChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:text-foreground",
      )}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function FavoritesEmptyState() {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground"
    >
      <Icon name="Star" className="size-6" />
      <p>
        В избранном пока пусто. Нажмите на звёздочку на карточке устройства, группы или
        сценария.
      </p>
    </div>
  );
}

function EmptyState({
  hasDevices,
  onReset,
}: {
  hasDevices: boolean;
  onReset(): void;
}) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground"
    >
      <Icon name="SearchX" className="size-6" />
      {hasDevices ? (
        <>
          <p>Ничего не найдено по текущим фильтрам.</p>
          <Button variant="outline" size="sm" onClick={onReset}>
            Сбросить фильтры
          </Button>
        </>
      ) : (
        <p>В аккаунте Яндекса пока нет устройств Умного дома.</p>
      )}
    </div>
  );
}

function matchesCategory(device: SmartHomeDevice, filter: CategoryFilter): boolean {
  return matchesCategoryId(device.category, filter);
}

function matchesCategoryId(category: DeviceCategory, filter: CategoryFilter): boolean {
  if (filter === "all") return true;
  if (filter === "socket") {
    return category === "socket" || category === "switch";
  }
  if (filter === "other") return category === "other";
  return category === "light";
}

function matchesStateFilter(
  capabilities: SmartHomeCapability[],
  filter: StateFilter,
): boolean {
  if (filter === "all") return true;
  const active = isCapabilitiesActive(capabilities);
  return filter === "active" ? active : !active;
}

function stateFilterLabel(
  filter: { id: StateFilter; label: string },
  counts: { active: number; inactive: number },
): string {
  if (filter.id === "active") return `${filter.label} (${counts.active})`;
  if (filter.id === "inactive") return `${filter.label} (${counts.inactive})`;
  return filter.label;
}
