import { useMemo, useState } from "react";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  DeviceCategory,
  SmartHomeAction,
  SmartHomeCapability,
  SmartHomeDevice,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { groupCapabilities, isCapabilitiesActive } from "./format";
import { OAuthGuide } from "./OAuthSetupCard";
import { ScenarioGrid } from "./ScenarioGrid";
import { DeviceCard, CardSection } from "./DeviceCard";
import { GroupCard } from "./GroupCard";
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

export function SmartHomePage(_props: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  const { rpc, state, loading, refreshing, refresh, retry, refreshSilent, toggleFavorite } =
    useSmartHome();
  const [roomFilter, setRoomFilter] = useState<RoomFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [householdFilter, setHouseholdFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  const snapshot = state.snapshot;
  const favorites = state.favorites;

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

  const roomNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const room of snapshot?.rooms ?? []) map.set(room.id, room.name);
    return map;
  }, [snapshot]);

  const baseDevices = useMemo(() => {
    const devices = snapshot?.devices ?? [];
    const term = search.trim().toLowerCase();
    return devices.filter((device) => {
      if (!state.showOtherDevices && device.category === "other") return false;
      if (householdFilter !== "all" && device.householdId !== householdFilter) return false;
      if (term !== "" && !device.name.toLowerCase().includes(term)) return false;
      if (!matchesCategory(device, categoryFilter)) return false;
      if (roomFilter === "favorites") return favoriteSets.devices.has(device.id);
      if (roomFilter === "no-room") return device.roomId === null;
      if (roomFilter !== "all") return device.roomId === roomFilter;
      return true;
    });
  }, [
    snapshot,
    search,
    categoryFilter,
    roomFilter,
    householdFilter,
    favoriteSets,
    state.showOtherDevices,
  ]);

  const deviceStateCounts = useMemo(() => {
    let active = 0;
    for (const device of baseDevices) {
      if (isCapabilitiesActive(device.capabilities)) active += 1;
    }
    return { active, inactive: baseDevices.length - active };
  }, [baseDevices]);

  const filteredDevices = useMemo(
    () =>
      baseDevices.filter((device) =>
        matchesStateFilter(device.capabilities, stateFilter),
      ),
    [baseDevices, stateFilter],
  );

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
        name: roomId === "" ? "Без комнаты" : roomNameById.get(roomId) ?? "Без комнаты",
        devices,
      }))
      .sort((left, right) => left.name.localeCompare(right.name, "ru"));
  }, [filteredDevices, roomNameById]);

  const filteredGroups = useMemo(() => {
    const groups = snapshot?.groups ?? [];
    if (groups.length === 0) return [];
    const term = search.trim().toLowerCase();
    const roomDeviceIds =
      roomFilter === "all" || roomFilter === "favorites" || roomFilter === "no-room"
        ? null
        : new Set(
            (snapshot?.devices ?? [])
              .filter((device) => device.roomId === roomFilter)
              .map((device) => device.id),
          );
    return groups.filter((group) => {
      if (householdFilter !== "all" && group.householdId !== householdFilter) {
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
      if (term !== "" && !group.name.toLowerCase().includes(term)) return false;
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
    search,
    categoryFilter,
    stateFilter,
    householdFilter,
    roomFilter,
    favoriteSets,
  ]);

  const filteredScenarios = useMemo(() => {
    const scenarios = snapshot?.scenarios ?? [];
    const term = search.trim().toLowerCase();
    return scenarios.filter((scenario) => {
      if (roomFilter === "favorites" && !favoriteSets.scenarios.has(scenario.id)) {
        return false;
      }
      if (term !== "" && !scenario.name.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [snapshot, search, roomFilter, favoriteSets]);

  const showOAuthOnly = !loading && !state.configured;
  const rooms = snapshot?.rooms ?? [];
  const hasNoRoom = (snapshot?.devices ?? []).some((device) => device.roomId === null);
  const multiHousehold = (snapshot?.households.length ?? 0) > 1;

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
      <div className="mx-auto box-border flex w-full max-w-5xl flex-col gap-5 px-4 pb-6 pt-3 md:px-5 md:pt-4">
        {showOAuthOnly ? (
          <OAuthGuide onOpenSettings={() => navigate.experimental_toSettings()} />
        ) : (
          <>
            {state.error === null ? null : (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <span className="min-w-0 flex-1">{state.error}</span>
                <Button size="sm" variant="outline" onClick={() => void retry()}>
                  <Icon name="RefreshCw" className="size-4" />
                  Повторить
                </Button>
              </div>
            )}

            {multiHousehold ? (
              <HouseholdSelector
                households={snapshot?.households ?? []}
                value={householdFilter}
                onChange={setHouseholdFilter}
              />
            ) : null}

            <div className="flex flex-col gap-2">
              <RoomTabs
                rooms={rooms}
                hasNoRoom={hasNoRoom}
                value={roomFilter}
                onChange={setRoomFilter}
              />
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1">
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
                <div className="flex flex-wrap gap-1">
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
                <div className="relative min-w-40 flex-1">
                  <Icon
                    name="Search"
                    className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    value={search}
                    placeholder="Поиск устройств"
                    aria-label="Поиск устройств"
                    className="h-8 pl-7 text-xs"
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-muted-foreground"
                  disabled={refreshing}
                  onClick={() => void refresh()}
                >
                  <Icon
                    name="RefreshCw"
                    className={cn("size-4", refreshing && "animate-spin")}
                  />
                  Обновить
                </Button>
              </div>
            </div>

            {filteredScenarios.length > 0 ? (
              <CardSection title="Сценарии" count={filteredScenarios.length}>
                <ScenarioGrid
                  scenarios={filteredScenarios}
                  favorites={favorites.scenarioIds}
                  onToggleFavorite={(id) => favorite("scenario", id)}
                  execute={runScenario}
                />
              </CardSection>
            ) : null}

            {filteredGroups.length > 0 ? (
              <CardSection title="Группы" count={filteredGroups.length}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
              </CardSection>
            ) : null}

            {filteredDevices.length === 0 ? (
              <EmptyState
                hasDevices={(snapshot?.devices.length ?? 0) > 0}
                onReset={() => {
                  setRoomFilter("all");
                  setCategoryFilter("all");
                  setStateFilter("all");
                  setSearch("");
                }}
              />
            ) : roomFilter === "all" ? (
              <div className="flex flex-col gap-4">
                {groupedByRoom.map((group) => (
                  <CardSection
                    key={group.roomId ?? "none"}
                    title={group.name}
                    count={group.devices.length}
                  >
                    <DeviceGrid
                      devices={group.devices}
                      favoriteDevices={favoriteSets.devices}
                      onToggleFavorite={(id) => favorite("device", id)}
                      execute={executeDevice}
                    />
                  </CardSection>
                ))}
              </div>
            ) : (
              <CardSection title="Устройства" count={filteredDevices.length}>
                <DeviceGrid
                  devices={filteredDevices}
                  favoriteDevices={favoriteSets.devices}
                  onToggleFavorite={(id) => favorite("device", id)}
                  execute={executeDevice}
                />
              </CardSection>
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
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
  hasNoRoom,
  value,
  onChange,
}: {
  rooms: Array<{ id: string; name: string }>;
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
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={value === tab.id}
          className={cn(
            "whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition-colors",
            value === tab.id
              ? "bg-state-active text-foreground"
              : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
          )}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function HouseholdSelector({
  households,
  value,
  onChange,
}: {
  households: Array<{ id: string; name: string }>;
  value: string;
  onChange(value: string): void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <Icon name="Building2" className="size-3.5 text-muted-foreground" />
      <button
        type="button"
        aria-pressed={value === "all"}
        className={cn(
          "rounded-md border px-2 py-0.5 transition-colors",
          value === "all"
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-card text-muted-foreground hover:text-foreground",
        )}
        onClick={() => onChange("all")}
      >
        Все дома
      </button>
      {households.map((household) => (
        <button
          key={household.id}
          type="button"
          aria-pressed={value === household.id}
          className={cn(
            "rounded-md border px-2 py-0.5 transition-colors",
            value === household.id
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card text-muted-foreground hover:text-foreground",
          )}
          onClick={() => onChange(household.id)}
        >
          {household.name}
        </button>
      ))}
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
      className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground"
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
