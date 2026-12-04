// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import { experimental_makeActionContext } from "@get-bb/plugin-sdk/testing";
import type {
  ExperimentalMessageAction,
  PluginComposerApi,
  PluginThreadAction,
  PluginThreadActionRegistration,
  PluginThreadActionTarget,
  ThreadChatMessageReference,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "../components/ui/icon";
import type {
  DialogSettings,
  NotifySettings,
  SmartHomeSnapshot,
  SmartHomeStation,
} from "../src/shared/schema";
import {
  AliceComposerNotifyButton,
  aliceHeaderThreadAction,
  aliceMenuThreadAction,
  aliceSpeakMessageAction,
  shortStationLabel,
} from "../src/ui/thread-voice";

const app = await loadPluginApp(() => import("../app"));
const panel = app.navPanels.find((entry) => entry.id === "home")!;
const settingsSection = app.settingsSections.find(
  (entry) => entry.id === "yandex-connection",
)!;

const snapshot: SmartHomeSnapshot = {
  providerId: "yandex-official",
  features: {
    realtimePush: false,
    stationTts: false,
    stationCommands: false,
    scenarios: true,
    groups: true,
  },
  fetchedAt: 1,
  households: [{ id: "hh", name: "Дом" }],
  rooms: [{ id: "room", name: "Кухня", householdId: "hh" }],
  groups: [
    {
      id: "group-1",
      name: "Люстры кухни",
      type: "devices.types.light",
      category: "light",
      householdId: "hh",
      deviceIds: ["dev-light"],
      capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
    },
  ],
  devices: [
    {
      id: "dev-light",
      name: "Люстра",
      type: "devices.types.light",
      category: "light",
      roomId: "room",
      householdId: "hh",
      groupIds: ["group-1"],
      capabilities: [
        { kind: "on_off", retrievable: true, split: false, on: true },
        { kind: "brightness", retrievable: true, value: 40, min: 1, max: 100, precision: 1 },
      ],
      properties: [],
      lastUpdated: null,
      connectionState: "online",
    },
    {
      id: "dev-socket",
      name: "Розетка чайника",
      type: "devices.types.socket",
      category: "socket",
      roomId: "room",
      householdId: "hh",
      groupIds: [],
      capabilities: [{ kind: "on_off", retrievable: true, split: false, on: false }],
      properties: [
        { instance: "power", kind: "float", value: 1234, unit: "watt" },
      ],
      lastUpdated: null,
      connectionState: "online",
    },
  ],
  scenarios: [
    { id: "scn-1", name: "Доброе утро", isActive: true, icon: null },
    { id: "scn-2", name: "Ночь", isActive: false, icon: null },
  ],
};

const favorites = { deviceIds: [], groupIds: [], scenarioIds: [] };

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

const station: SmartHomeStation = {
  id: "iot-station-1",
  quasarId: "q1",
  platform: "yandexstation",
  name: "Станция на кухне",
  roomId: "room",
  roomName: "Кухня",
  householdId: "hh",
  householdName: "Дом",
  online: true,
  mode: "local",
  player: {
    playing: true,
    volume: 0.5,
    aliceState: "SPEAKING",
    title: "Песня",
    subtitle: "Артист",
    hasNext: true,
    hasPrev: true,
  },
};

function renderDashboard(overrides: {
  snapshot?: SmartHomeSnapshot | null;
  deviceAction?: (input: { deviceId: string; actions: unknown[] }) => unknown;
  batchDeviceAction?: (input: { deviceIds: string[]; actions: unknown[] }) => unknown;
  runScenario?: (input: { scenarioId: string }) => unknown;
  toggleFavorite?: (input: { kind: string; id: string }) => unknown;
  hideOfflineDevices?: boolean;
  hideSensors?: boolean;
  showGroups?: boolean;
  quasarConfigured?: boolean;
  realtimeConnected?: boolean;
  stations?: SmartHomeStation[];
  notify?: NotifySettings;
  stationPlayer?: (input: { deviceId: string; action: string; volume?: number }) => unknown;
  stationSay?: (input: { deviceId: string; text: string }) => unknown;
  stationCommand?: (input: { deviceId: string; text: string }) => unknown;
} = {}): RenderedSlot {
  const quasarConfigured = overrides.quasarConfigured ?? false;
  const realtimeConnected = overrides.realtimeConnected ?? false;
  const showGroups = overrides.showGroups ?? false;
  return renderSlot(panel, { subPath: "" }, {
    rpc: {
      getSnapshot: () => ({
        configured: overrides.snapshot === null ? false : true,
        snapshot: overrides.snapshot === undefined ? snapshot : overrides.snapshot,
        favorites,
        pollIntervalSec: 0,
        showOtherDevices: true,
        hideOfflineDevices: overrides.hideOfflineDevices ?? true,
        hideSensors: overrides.hideSensors ?? true,
        showGroups,
        error: null,
      }),
      getStatus: () => ({
        configured: true,
        providerId: "yandex-official",
        pollIntervalSec: 0,
        showOtherDevices: true,
        hideOfflineDevices: true,
        hideSensors: true,
        showGroups,
        quasarConfigured,
        quasarRealtime: true,
        glagolLocal: true,
      }),
      testConnection: () => ({ ok: true, deviceCount: 2, scenarioCount: 2 }),
      panelHeartbeat: () => ({
        quasarConfigured,
        realtimeConnected,
        localStations: 0,
      }),
      getStations: () => ({
        quasarConfigured,
        realtimeConnected,
        stations: overrides.stations ?? [],
        notify: overrides.notify ?? EMPTY_NOTIFY,
        error: null,
      }),
      stationPlayer: (input: { deviceId: string; action: string; volume?: number }) =>
        overrides.stationPlayer?.(input) ?? { ok: true },
      stationSay: (input: { deviceId: string; text: string }) =>
        overrides.stationSay?.(input) ?? { ok: true },
      stationCommand: (input: { deviceId: string; text: string }) =>
        overrides.stationCommand?.(input) ?? { ok: true },
      deviceAction: (input: { deviceId: string; actions: unknown[] }) =>
        overrides.deviceAction?.(input) ?? { ok: true },
      batchDeviceAction: (input: { deviceIds: string[]; actions: unknown[] }) =>
        overrides.batchDeviceAction?.(input) ?? { ok: true },
      groupAction: () => ({ ok: true }),
      runScenario: (input: { scenarioId: string }) =>
        overrides.runScenario?.(input) ?? { ok: true },
      toggleFavorite: (input: { kind: string; id: string }) =>
        overrides.toggleFavorite?.(input) ?? {
          favorites: { deviceIds: ["dev-light"], groupIds: [], scenarioIds: [] },
        },
    } as never,
  });
}

const COLLAPSED_KEY = "test-plugin:collapsed-sections";
const HOUSEHOLD_KEY = "test-plugin:household";

function sectionHeader(name: RegExp): HTMLElement {
  const header = screen
    .getAllByRole("button", { name })
    .find((button) => button.hasAttribute("aria-expanded"));
  if (header === undefined) throw new Error(`Секция ${String(name)} не найдена`);
  return header as HTMLElement;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Icon", () => {
  it.each(["Speaker", "SkipBack", "SkipForward", "Send"])(
    "рендерит локальный SVG для %s",
    (name) => {
      const { container } = render(<Icon name={name} className="size-4" />);

      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg?.getAttribute("stroke")).toBe("currentColor");
      expect(container.querySelector("span")).toBeNull();
    },
  );

  it("пробрасывает неизвестную иконку в experimental_Icon", () => {
    const { container } = render(
      <Icon name="alice-smart-home/yandex" className="size-4" />,
    );

    expect(container.querySelector("svg")).toBeNull();
    expect(
      container.querySelector('[data-icon="alice-smart-home/yandex"]'),
    ).not.toBeNull();
  });
});

describe("панель «Умный дом»", () => {
  it("показывает онбординг без токена и генерирует OAuth-ссылку", async () => {
    const slot = renderDashboard({ snapshot: null });
    await screen.findByText("Подключите Умный дом с Алисой");

    const input = screen.getByLabelText("Client ID вашего приложения");
    fireEvent.change(input, { target: { value: "my client" } });

    await waitFor(() => {
      expect(
        screen.getByText(
          "https://oauth.yandex.ru/authorize?response_type=token&client_id=my%20client",
        ),
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Открыть настройки/ }));
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_toSettings",
    });
  });

  it("рендерит сценарии, группы, свет и розетки", async () => {
    renderDashboard({ showGroups: true });
    expect(await screen.findByText("Доброе утро")).toBeTruthy();
    expect(screen.getByText("Ночь")).toBeTruthy();
    expect(screen.getByText("Люстры кухни")).toBeTruthy();
    expect(screen.getAllByText("Люстра").length).toBeGreaterThan(0);
    expect(screen.getByText("Розетка чайника")).toBeTruthy();
    expect(screen.getAllByText("40%").length).toBeGreaterThan(0);
    expect(screen.getByText("Выключено")).toBeTruthy();
  });

  it("скрывает секцию «Группы» по умолчанию", async () => {
    renderDashboard();
    await screen.findByText("Розетка чайника");

    expect(screen.queryByText("Люстры кухни")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Группы/ })).toBeNull();
  });

  it("переключает розетку через компактный тумблер", async () => {
    const calls: Array<{ deviceId: string; actions: unknown[] }> = [];
    renderDashboard({
      deviceAction: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    const toggle = await screen.findByRole("switch", {
      name: "Включить «Розетка чайника»",
    });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(calls).toEqual([
        { deviceId: "dev-socket", actions: [{ kind: "on_off", on: true }] },
      ]);
    });
  });

  it("запускает сценарий", async () => {
    const calls: Array<{ scenarioId: string }> = [];
    renderDashboard({
      runScenario: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });
    fireEvent.click(await screen.findByText("Доброе утро"));
    await waitFor(() => {
      expect(calls).toEqual([{ scenarioId: "scn-1" }]);
    });
  });

  it("скрывает служебные сценарии BB из блока «Сценарии»", async () => {
    renderDashboard({
      snapshot: {
        ...snapshot,
        scenarios: [
          ...snapshot.scenarios,
          { id: "scn-bb", name: "BB 0e4a7407", isActive: false, icon: null },
        ],
      },
    });
    await screen.findByText("Доброе утро");
    expect(screen.getByText("Ночь")).toBeTruthy();
    expect(screen.queryByText("BB 0e4a7407")).toBeNull();
  });

  it("переключает избранное", async () => {
    const calls: Array<{ kind: string; id: string }> = [];
    renderDashboard({
      toggleFavorite: (input) => {
        calls.push(input);
        return { favorites };
      },
    });
    await screen.findByText("Люстра");
    const stars = screen.getAllByRole("button", { name: /Добавить в избранное/ });
    fireEvent.click(stars[0]!);
    await waitFor(() => {
      expect(calls.length).toBe(1);
    });
    expect(calls[0]?.kind).toBe("scenario");
  });

  it("показывает встроенную капсулу яркости без раскрытия параметров", async () => {
    const calls: Array<{ deviceId: string; actions: unknown[] }> = [];
    renderDashboard({
      deviceAction: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    await screen.findByText("Люстра");
    expect(screen.getAllByText("40%").length).toBeGreaterThan(0);

    const slider = await screen.findByLabelText("Яркость");
    fireEvent.change(slider, { target: { value: "75" } });
    fireEvent.keyUp(slider, { key: "Enter" });

    await waitFor(() => {
      expect(calls).toEqual([
        { deviceId: "dev-light", actions: [{ kind: "brightness", value: 75 }] },
      ]);
    });
    expect(screen.queryByRole("button", { name: "Параметры «Люстра»" })).toBeNull();
  });

  it("раскрывает дополнительные параметры лампы при наличии температуры", async () => {
    const withTemperature: SmartHomeSnapshot = {
      ...snapshot,
      devices: snapshot.devices.map((device) =>
        device.id === "dev-light"
          ? {
              ...device,
              capabilities: [
                ...device.capabilities,
                {
                  kind: "temperature_k" as const,
                  retrievable: true,
                  value: 4000,
                  min: 2700,
                  max: 6500,
                },
              ],
            }
          : device,
      ),
    };
    renderDashboard({ snapshot: withTemperature });

    await screen.findByText("Люстра");
    expect(await screen.findByLabelText("Яркость")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Параметры «Люстра»" }));
    expect(await screen.findByText("Цветовая температура")).toBeTruthy();
  });

  it("фильтрует устройства по поиску и комнатам", async () => {
    renderDashboard();
    await screen.findByText("Розетка чайника");

    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "розетка" },
    });

    await waitFor(() => {
      expect(screen.queryByText("Люстра")).toBeNull();
    });
    expect(screen.getByText("Розетка чайника")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "нет такого" },
    });
    expect(await screen.findByText("Ничего не найдено по текущим фильтрам.")).toBeTruthy();
  });

  it("вкладка «Избранное» оставляет только избранные сценарии и группы", async () => {
    renderSlot(panel, { subPath: "" }, {
      rpc: {
        getSnapshot: () => ({
          configured: true,
          snapshot,
          favorites: { deviceIds: ["dev-socket"], groupIds: [], scenarioIds: ["scn-2"] },
          pollIntervalSec: 0,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          showGroups: true,
          error: null,
        }),
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 0,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
        }),
        testConnection: () => ({ ok: true }),
        deviceAction: () => ({ ok: true }),
        batchDeviceAction: () => ({ ok: true }),
        groupAction: () => ({ ok: true }),
        runScenario: () => ({ ok: true }),
      } as never,
    });

    fireEvent.click(await screen.findByRole("button", { name: "Избранное" }));

    await waitFor(() => {
      expect(screen.queryByText("Доброе утро")).toBeNull();
    });
    expect(screen.getByText("Ночь")).toBeTruthy();
    expect(screen.queryByText("Люстры кухни")).toBeNull();
    expect(screen.getByText("Розетка чайника")).toBeTruthy();
    expect(screen.queryByText("Люстра")).toBeNull();
  });

  it("фильтр «Розетки» включает реле, а поиск фильтрует сценарии", async () => {
    const withSwitch: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        ...snapshot.devices,
        {
          id: "dev-relay",
          name: "Реле вентиляции",
          type: "devices.types.switch",
          category: "switch",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [{ kind: "on_off", retrievable: true, split: false, on: false }],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };
    renderDashboard({ snapshot: withSwitch });

    await screen.findByText("Реле вентиляции");
    fireEvent.click(screen.getByRole("button", { name: "Розетки" }));

    await waitFor(() => {
      expect(screen.queryByText("Люстра")).toBeNull();
    });
    expect(screen.getByText("Реле вентиляции")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Все" })[1]!);
    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "ночь" },
    });
    await waitFor(() => {
      expect(screen.queryByText("Доброе утро")).toBeNull();
    });
    expect(screen.getByText("Ночь")).toBeTruthy();
  });

  it("фильтрует устройства и группы по состоянию", async () => {
    renderDashboard({ showGroups: true });
    await screen.findByText("Розетка чайника");

    expect(screen.getByRole("button", { name: "Активные (1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Неактивные (1)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Активные (1)" }));
    await waitFor(() => {
      expect(screen.queryByText("Розетка чайника")).toBeNull();
    });
    expect(screen.getAllByText("Люстра").length).toBeGreaterThan(0);
    expect(screen.getByText("Люстры кухни")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Неактивные (1)" }));
    await waitFor(() => {
      expect(screen.queryByText("Люстра")).toBeNull();
    });
    expect(screen.getByText("Розетка чайника")).toBeTruthy();
    expect(screen.queryByText("Люстры кухни")).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: "Все" })[2]!);
    await waitFor(() => {
      expect(screen.getByText("Люстра")).toBeTruthy();
    });
    expect(screen.getByText("Розетка чайника")).toBeTruthy();
    expect(screen.getByText("Люстры кухни")).toBeTruthy();
  });

  it("сбрасывает фильтр состояния вместе с остальными фильтрами", async () => {
    renderDashboard({ showGroups: true });
    await screen.findByText("Розетка чайника");

    fireEvent.click(screen.getByRole("button", { name: "Активные (1)" }));
    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "розетка" },
    });
    expect(
      await screen.findByText("Ничего не найдено по текущим фильтрам."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Сбросить фильтры/ }));

    await waitFor(() => {
      expect(screen.getByText("Розетка чайника")).toBeTruthy();
    });
    expect(screen.getByText("Люстра")).toBeTruthy();
    expect(screen.getByText("Люстры кухни")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Все" })[2]?.getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("показывает баннер ошибки и повторяет запрос", async () => {
    const slot = renderSlot(panel, { subPath: "" }, {
      rpc: {
        getSnapshot: () => ({
          configured: true,
          snapshot,
          favorites,
          pollIntervalSec: 0,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          error: "Сервис временно недоступен",
        }),
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 0,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
        }),
        testConnection: () => ({ ok: false, error: "нет" }),
        deviceAction: () => ({ ok: true }),
        batchDeviceAction: () => ({ ok: true }),
        groupAction: () => ({ ok: true }),
        runScenario: () => ({ ok: true }),
        toggleFavorite: () => ({ favorites }),
      } as never,
    });

    expect(await screen.findByText("Сервис временно недоступен")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    await waitFor(() => {
      expect(
        slot.inspection.rpcCalls.filter((call) => call.method === "getSnapshot").length,
      ).toBeGreaterThan(1);
    });
  });

  it("показывает toggle-возможности устройства", async () => {
    const calls: Array<{ deviceId: string; actions: unknown[] }> = [];
    const withToggle: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        {
          id: "dev-relay",
          name: "Реле",
          type: "devices.types.switch",
          category: "switch",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [
            { kind: "on_off", retrievable: true, split: false, on: true },
            { kind: "toggle", instance: "backlight", retrievable: true, value: false },
          ],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };
    renderDashboard({
      snapshot: withToggle,
      deviceAction: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Параметры «Реле»" }),
    );
    const checkbox = (await screen.findByLabelText("backlight")) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(calls).toEqual([
        { deviceId: "dev-relay", actions: [{ kind: "toggle", instance: "backlight", value: true }] },
      ]);
    });
  });

  it("сворачивает комнату по заголовку и сохраняет выбор", async () => {
    renderDashboard();
    await screen.findByText("Люстра");

    const header = sectionHeader(/^Кухня/);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header);

    await waitFor(() => {
      expect(screen.queryByText("Люстра")).toBeNull();
    });
    expect(localStorage.getItem(COLLAPSED_KEY)).toContain("room:room");

    fireEvent.click(sectionHeader(/^Кухня/));
    expect(await screen.findByText("Люстра")).toBeTruthy();
  });

  it("сворачивает и разворачивает все секции одной кнопкой", async () => {
    renderDashboard();
    await screen.findByText("Люстра");

    fireEvent.click(screen.getByRole("button", { name: "Свернуть всё" }));
    await waitFor(() => {
      expect(screen.queryByText("Люстра")).toBeNull();
    });
    expect(screen.queryByText("Доброе утро")).toBeNull();
    expect(screen.queryByText("Люстры кухни")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Развернуть всё" }));
    expect(await screen.findByText("Люстра")).toBeTruthy();
    expect(screen.getByText("Доброе утро")).toBeTruthy();
  });

  it("автоматически раскрывает свёрнутую комнату при поиске", async () => {
    renderDashboard();
    await screen.findByText("Люстра");

    fireEvent.click(sectionHeader(/^Кухня/));
    await waitFor(() => {
      expect(screen.queryByText("Люстра")).toBeNull();
    });

    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "Люстра" },
    });

    expect(await screen.findByText("Люстра")).toBeTruthy();
    expect(sectionHeader(/^Кухня/).getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.getItem(COLLAPSED_KEY)).toContain("room:room");
  });

  it("фильтрует комнаты и сбрасывает выбор при смене дома", async () => {
    const multi: SmartHomeSnapshot = {
      ...snapshot,
      households: [
        { id: "hh", name: "Дом" },
        { id: "hh2", name: "Дача" },
      ],
      rooms: [
        { id: "room", name: "Кухня", householdId: "hh" },
        { id: "room-2", name: "Спальня", householdId: "hh2" },
      ],
      groups: [],
      scenarios: [],
      devices: [
        ...snapshot.devices,
        {
          id: "dev-dacha",
          name: "Лампа на даче",
          type: "devices.types.light",
          category: "light",
          roomId: "room-2",
          householdId: "hh2",
          groupIds: [],
          capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };
    renderDashboard({ snapshot: multi });
    fireEvent.click(await screen.findByRole("button", { name: "Все дома" }));
    await screen.findByText("Лампа на даче");

    fireEvent.click(screen.getByRole("button", { name: "Кухня 1" }));
    await waitFor(() => {
      expect(screen.queryByText("Лампа на даче")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Дача" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Кухня 1" })).toBeNull();
    });
    expect(screen.getByRole("button", { name: "Спальня 1" })).toBeTruthy();
    expect(await screen.findByText("Лампа на даче")).toBeTruthy();
    expect(screen.queryByText("Люстра")).toBeNull();
  });

  it("добавляет дом к дублирующимся комнатам и скрывает пустые комнаты", async () => {
    const duplicated: SmartHomeSnapshot = {
      ...snapshot,
      households: [
        { id: "hh", name: "Дом 1" },
        { id: "hh2", name: "Дом 2" },
      ],
      rooms: [
        { id: "room", name: "Зал", householdId: "hh" },
        { id: "room-2", name: "Зал", householdId: "hh2" },
        { id: "room-empty", name: "Игровая", householdId: "hh" },
      ],
      groups: [],
      scenarios: [],
      devices: [
        {
          ...snapshot.devices[0]!,
          roomId: "room",
          householdId: "hh",
        },
        {
          id: "dev-dacha",
          name: "Лампа в доме 2",
          type: "devices.types.light",
          category: "light",
          roomId: "room-2",
          householdId: "hh2",
          groupIds: [],
          capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };
    renderDashboard({ snapshot: duplicated });

    fireEvent.click(await screen.findByRole("button", { name: "Все дома" }));
    await screen.findByText("Лампа в доме 2");
    expect(
      screen.getAllByRole("button", { name: /Зал · Дом 1/ }).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByRole("button", { name: /Зал · Дом 2/ }).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Зал · Дом 1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Зал · Дом 2").length).toBeGreaterThan(0);
    expect(screen.queryByText("Игровая")).toBeNull();
  });

  it("по умолчанию открывает дом с наибольшим числом устройств", async () => {
    const multi: SmartHomeSnapshot = {
      ...snapshot,
      households: [
        { id: "hh", name: "Дом" },
        { id: "hh2", name: "Дача" },
      ],
      rooms: [
        { id: "room", name: "Кухня", householdId: "hh" },
        { id: "room-2", name: "Спальня", householdId: "hh2" },
      ],
      groups: [],
      scenarios: [],
      devices: [
        ...snapshot.devices,
        {
          id: "dev-dacha",
          name: "Лампа на даче",
          type: "devices.types.light",
          category: "light",
          roomId: "room-2",
          householdId: "hh2",
          groupIds: [],
          capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };

    expect(localStorage.getItem(HOUSEHOLD_KEY)).toBeNull();
    renderDashboard({ snapshot: multi });

    await screen.findByText("Люстра");
    expect(screen.queryByText("Лампа на даче")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Дом" }).getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Все дома" }));

    expect(await screen.findByText("Лампа на даче")).toBeTruthy();
    expect(localStorage.getItem(HOUSEHOLD_KEY)).toBe("all");
  });

  it("скрывает датчики при hideSensors и показывает при отключении", async () => {
    const withSensors: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        ...snapshot.devices,
        {
          id: "dev-sensor",
          name: "Датчик температуры",
          type: "devices.types.sensor",
          category: "other",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [],
          properties: [
            { instance: "temperature", kind: "float", value: 22.5, unit: "celsius" },
          ],
          lastUpdated: null,
          connectionState: "online",
        },
        {
          id: "dev-motion",
          name: "Датчик движения",
          type: "devices.types.sensor.motion",
          category: "other",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };

    renderDashboard({ snapshot: withSensors, hideSensors: true });
    await screen.findByText("Люстра");
    expect(screen.queryByText("Датчик температуры")).toBeNull();
    expect(screen.queryByText("Датчик движения")).toBeNull();
    expect(screen.queryByText("Без управления")).toBeNull();
  });

  it("показывает датчики в секции «Без управления» при hideSensors=false", async () => {
    const withSensors: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        ...snapshot.devices,
        {
          id: "dev-motion",
          name: "Датчик движения",
          type: "devices.types.sensor.motion",
          category: "other",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };

    renderDashboard({ snapshot: withSensors, hideSensors: false });
    await screen.findByText("Люстра");

    fireEvent.click(sectionHeader(/^Без управления/));
    expect(await screen.findByText("Датчик движения")).toBeTruthy();
  });

  it("переключает всю комнату мастер-тумблером через batchDeviceAction", async () => {
    const calls: Array<{ deviceIds: string[]; actions: unknown[] }> = [];
    renderDashboard({
      batchDeviceAction: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    await screen.findByText("Люстра");
    const master = screen.getByRole("switch", {
      name: "Выключить всё в «Кухня»",
    });
    fireEvent.click(master);

    await waitFor(() => {
      expect(calls).toEqual([
        {
          deviceIds: ["dev-light", "dev-socket"],
          actions: [{ kind: "on_off", on: false }],
        },
      ]);
    });
  });

  it("скрывает оффлайн-устройства и показывает их по чипу", async () => {
    const offline: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        ...snapshot.devices,
        {
          id: "dev-off",
          name: "Лампа в подвале",
          type: "devices.types.light",
          category: "light",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [{ kind: "on_off", retrievable: true, split: false, on: false }],
          properties: [],
          lastUpdated: null,
          connectionState: "offline",
        },
      ],
    };
    renderDashboard({ snapshot: offline, hideOfflineDevices: true });

    await screen.findByText("Люстра");
    expect(screen.queryByText("Лампа в подвале")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Оффлайн: 1 (скрыты)" }),
    );

    expect(await screen.findByText("Лампа в подвале")).toBeTruthy();
    expect(screen.getByText("Не в сети")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Оффлайн: 1 (показаны)" }),
    ).toBeTruthy();
  });

  it("выносит неуправляемые устройства в свёрнутую секцию «Без управления»", async () => {
    const withHub: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        ...snapshot.devices,
        {
          id: "dev-hub",
          name: "Хаб",
          type: "devices.types.hub",
          category: "other",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };
    renderDashboard({ snapshot: withHub });

    await screen.findByText("Люстра");
    expect(screen.queryByText("Хаб")).toBeNull();

    const header = sectionHeader(/^Без управления/);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(header);

    expect(await screen.findByText("Хаб")).toBeTruthy();
  });

  it("не показывает оффлайн-лампу включённой при устаревшем on: true", async () => {
    const offlineOn: SmartHomeSnapshot = {
      ...snapshot,
      groups: [],
      devices: [
        {
          ...snapshot.devices[0]!,
          connectionState: "offline",
        },
      ],
    };
    renderDashboard({ snapshot: offlineOn, hideOfflineDevices: false });

    await screen.findByText("Люстра");
    expect(screen.getByText("Не в сети")).toBeTruthy();
    expect(screen.queryByText(/^Вкл/)).toBeNull();

    const toggle = screen.getByRole("switch", { name: "Включить «Люстра»" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("показывает пустое состояние вкладки «Избранное»", async () => {
    renderDashboard();
    await screen.findByText("Розетка чайника");

    fireEvent.click(screen.getByRole("button", { name: "Избранное" }));

    expect(
      await screen.findByText(
        "В избранном пока пусто. Нажмите на звёздочку на карточке устройства, группы или сценария.",
      ),
    ).toBeTruthy();
  });
  it("показывает комнату Станции заметным бейджем", async () => {
    renderDashboard({
      quasarConfigured: true,
      stations: [station],
    });

    expect(await screen.findByText("Станция на кухне")).toBeTruthy();
    const badges = screen
      .getAllByText("Кухня")
      .filter((element) => element.getAttribute("title") === "Комната: Кухня");
    expect(badges).toHaveLength(1);
  });

  it("находит Станцию по названию комнаты", async () => {
    renderDashboard({
      quasarConfigured: true,
      stations: [{ ...station, id: "iot-station-2", name: "Колонка" }],
    });

    await screen.findByText("Колонка");
    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "кухня" },
    });
    await waitFor(() => {
      expect(screen.queryByText("Колонка")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Поиск устройств"), {
      target: { value: "спальня" },
    });
    await waitFor(() => {
      expect(screen.queryByText("Колонка")).toBeNull();
    });
  });

  it("растягивает композер Станции на всю ширину карточки", async () => {
    renderDashboard({
      quasarConfigured: true,
      realtimeConnected: true,
      stations: [station],
    });

    const field = await screen.findByLabelText("Текст для Станции");
    expect(field.className).toContain("w-full");

    const wrapper = field.parentElement;
    expect(wrapper?.className).toContain("w-full");

    const form = wrapper?.closest("form");
    expect(form?.className).toContain("w-full");
    expect(form?.className).toContain("rounded-xl");
  });

  it("рендерит Станции, управляет плеером и отправляет текст", async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    const slot = renderDashboard({
      quasarConfigured: true,
      realtimeConnected: true,
      stations: [station],
      stationPlayer: (input) => {
        calls.push({ method: "stationPlayer", input });
        return { ok: true };
      },
      stationSay: (input) => {
        calls.push({ method: "stationSay", input });
        return { ok: true };
      },
      stationCommand: (input) => {
        calls.push({ method: "stationCommand", input });
        return { ok: true };
      },
    });

    expect(await screen.findByText("Станция на кухне")).toBeTruthy();
    expect(screen.getByText("Realtime")).toBeTruthy();
    expect(screen.getByText("Песня · Артист")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Пауза" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "stationPlayer",
        input: { deviceId: "iot-station-1", action: "pause" },
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Следующий трек" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "stationPlayer",
        input: { deviceId: "iot-station-1", action: "next" },
      });
    });

    fireEvent.change(screen.getByLabelText("Текст для Станции"), {
      target: { value: "Привет" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "stationSay",
        input: { deviceId: "iot-station-1", text: "Привет" },
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Команда" }));
    fireEvent.change(screen.getByLabelText("Текст для Станции"), {
      target: { value: "включи свет" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "stationCommand",
        input: { deviceId: "iot-station-1", text: "включи свет" },
      });
    });

    await waitFor(() => {
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "panelHeartbeat"),
      ).toBe(true);
    });
  });

  it("отправляет текст по Enter и не отправляет по Shift+Enter", async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    renderDashboard({
      quasarConfigured: true,
      realtimeConnected: true,
      stations: [station],
      stationSay: (input) => {
        calls.push({ method: "stationSay", input });
        return { ok: true };
      },
    });

    await screen.findByText("Станция на кухне");

    const field = screen.getByLabelText("Текст для Станции");
    fireEvent.change(field, { target: { value: "Привет" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(calls).toEqual([]);

    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "stationSay",
        input: { deviceId: "iot-station-1", text: "Привет" },
      });
    });
  });

  it("показывает подсказки title на ключевых элементах управления", async () => {
    renderDashboard({
      quasarConfigured: true,
      realtimeConnected: true,
      stations: [station],
    });

    await screen.findByText("Станция на кухне");

    const toggle = screen.getByRole("switch", {
      name: "Включить «Розетка чайника»",
    });
    expect(toggle.getAttribute("title")).toBe("Включить «Розетка чайника»");

    const star = screen.getAllByRole("button", { name: "Добавить в избранное" })[0]!;
    expect(star.getAttribute("title")).toBe("Добавить в избранное");

    expect(screen.getByText("Wi-Fi").getAttribute("title")).toBe(
      "Локальное подключение по Wi-Fi (Glagol): мгновенный плеер, громкость и текущий трек",
    );
    expect(screen.getByText("Realtime").getAttribute("title")).toBe(
      "Подключён Quasar WebSocket: изменения состояния приходят мгновенно",
    );
    expect(screen.getByRole("button", { name: "Сказать" }).getAttribute("title")).toBe(
      "Озвучить текст голосом Алисы на колонке (TTS)",
    );
    expect(screen.getByRole("button", { name: "Команда" }).getAttribute("title")).toBe(
      "Выполнить как голосовую команду Алисе (например: «включи музыку», «таймер 5 минут»)",
    );
    expect(screen.getByRole("button", { name: "Пауза" }).getAttribute("title")).toBe(
      "Пауза",
    );
  });

  it("исключает Станции из секции «Без управления»", async () => {
    const withStationDevice: SmartHomeSnapshot = {
      ...snapshot,
      devices: [
        ...snapshot.devices,
        {
          id: "iot-station-1",
          name: "Колонка",
          type: "devices.types.smart_speaker",
          category: "other",
          roomId: "room",
          householdId: "hh",
          groupIds: [],
          capabilities: [],
          properties: [],
          lastUpdated: null,
          connectionState: "online",
        },
      ],
    };
    renderDashboard({
      snapshot: withStationDevice,
      quasarConfigured: true,
      stations: [station],
    });

    expect(await screen.findByText("Станция на кухне")).toBeTruthy();
    expect(screen.queryByText("Колонка")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Без управления/ }),
    ).toBeNull();
  });
});

describe("секция настроек", () => {
  it("проверяет подключение и показывает результат", async () => {
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
        }),
        testConnection: () => ({ ok: true, deviceCount: 12, scenarioCount: 5 }),
      } as never,
    });

    fireEvent.click(await screen.findByRole("button", { name: /Проверить подключение/ }));

    expect(
      await screen.findByText("Подключено: 12 устройств, 5 сценариев"),
    ).toBeTruthy();
  });

  it("передаёт ошибку проверки подключения", async () => {
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
        }),
        testConnection: () => ({
          ok: false,
          error: "Недействительный OAuth-токен",
        }),
      } as never,
    });

    fireEvent.click(await screen.findByRole("button", { name: /Проверить подключение/ }));
    expect(await screen.findByText("Недействительный OAuth-токен")).toBeTruthy();
  });

  it("проверяет Quasar и настраивает голосовые уведомления", async () => {
    const calls: unknown[] = [];
    let notifyState: NotifySettings = { ...EMPTY_NOTIFY };
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          quasarConfigured: true,
          quasarRealtime: true,
          glagolLocal: true,
        }),
        testConnection: () => ({ ok: true, deviceCount: 1, scenarioCount: 1 }),
        getStations: () => ({
          quasarConfigured: true,
          realtimeConnected: false,
          stations: [station],
          notify: EMPTY_NOTIFY,
          error: null,
        }),
        quasarTestConnection: () => ({
          ok: true,
          speakerCount: 1,
          localCount: 1,
        }),
        setNotifySettings: (input: { stationId?: string; onIdle?: boolean }) => {
          calls.push(input);
          notifyState = { ...notifyState, ...input };
          return { ok: true, notify: notifyState };
        },
        stationSay: (input: { deviceId: string; text: string }) => {
          calls.push(input);
          return { ok: true };
        },
      } as never,
    });

    fireEvent.click(await screen.findByRole("button", { name: /Проверить Quasar/ }));
    expect(
      await screen.findByText("Подключено: 1 Станций (1 локально по Wi-Fi)"),
    ).toBeTruthy();

    expect(
      await screen.findByRole("option", {
        name: "Станция на кухне — Кухня",
      }),
    ).toBeTruthy();

    fireEvent.change(await screen.findByLabelText("Станция для уведомлений"), {
      target: { value: "iot-station-1" },
    });
    await waitFor(() => {
      expect(calls).toContainEqual({ stationId: "iot-station-1" });
    });
    expect(await screen.findByLabelText("Станция для уведомлений")).toHaveProperty(
      "value",
      "iot-station-1",
    );

    fireEvent.click(screen.getByLabelText("Завершение треда"));
    await waitFor(() => {
      expect(calls).toContainEqual({ onIdle: true });
    });

    fireEvent.click(screen.getByRole("button", { name: "Тест озвучки" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        deviceId: "iot-station-1",
        text: "Проверка голосовых уведомлений BB",
      });
    });
  });

  it("переключает режимы тредов и ответа из настроек", async () => {
    const calls: unknown[] = [];
    let notifyState: NotifySettings = { ...EMPTY_NOTIFY };
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          quasarConfigured: true,
          quasarRealtime: true,
          glagolLocal: true,
        }),
        getStations: () => ({
          quasarConfigured: true,
          realtimeConnected: false,
          stations: [station],
          notify: EMPTY_NOTIFY,
          error: null,
        }),
        setNotifySettings: (input: Partial<NotifySettings>) => {
          calls.push(input);
          notifyState = { ...notifyState, ...input };
          return { ok: true, notify: notifyState };
        },
      } as never,
    });

    fireEvent.change(await screen.findByLabelText("Какие треды озвучивать"), {
      target: { value: "all" },
    });
    await waitFor(() => {
      expect(calls).toContainEqual({ scope: "all" });
    });

    fireEvent.change(screen.getByLabelText("Что озвучивать в ответе"), {
      target: { value: "status" },
    });
    await waitFor(() => {
      expect(calls).toContainEqual({ replyMode: "status" });
    });
  });
});

function threadTarget(id: string): PluginThreadActionTarget {
  return {
    id,
    projectId: "project-test",
    parentThreadId: null,
    parentNotifications: "off",
    archivedAt: null,
    pinnedAt: null,
    sectionId: null,
    isUnread: false,
    isHidden: false,
    status: "idle",
    environment: null,
  };
}

function threadMessage(
  overrides: Partial<ThreadChatMessageReference> = {},
): ThreadChatMessageReference {
  return {
    id: "msg-1",
    threadId: "thr-voice",
    role: "assistant",
    text: "**Готово**",
    sourceSeqEnd: 1,
    experimental_messageSeq: 1,
    experimental_settled: true,
    experimental_attachments: [],
    experimental_imageUrls: [],
    ...overrides,
  };
}

const threadNotifyStations = [
  {
    id: "iot-station-1",
    name: "Станция на кухне",
    roomName: "Кухня",
    online: true,
  },
  {
    id: "iot-station-2",
    name: "Колонка в спальне",
    roomName: null,
    online: false,
  },
];

function notifyStatesResponse(overrides: {
  quasarConfigured?: boolean;
  stationId?: string;
  states?: Record<string, { enabled: boolean; stationId: string | null }>;
} = {}) {
  return {
    quasarConfigured: overrides.quasarConfigured ?? true,
    notify: {
      ...EMPTY_NOTIFY,
      stationId: overrides.stationId ?? "iot-station-1",
    },
    stations: threadNotifyStations,
    states: overrides.states ?? {},
  };
}

function ThreadActionProbe<Data>({
  registration,
  target,
  composer = null,
  onItem,
}: {
  registration: PluginThreadActionRegistration<Data>;
  target: PluginThreadActionTarget;
  composer?: Partial<PluginComposerApi> | null;
  onItem?: (item: PluginThreadAction | null) => void;
}) {
  const data = registration.useData!({
    threadIds: [target.id],
    experimental_threads: [target],
  });
  const item = registration.item({
    thread: target,
    data,
    ...experimental_makeActionContext(),
    composer: composer as PluginComposerApi | null,
  });
  onItem?.(item);
  return <div data-testid="thread-action">{item ? item.label : "hidden"}</div>;
}

const threadComposer = {
  scope: {
    kind: "thread" as const,
    threadId: "thr-voice",
    projectId: "project-test",
    environmentId: null,
  },
};

function MessageActionProbe({
  message,
  selection,
  onItem,
  onSelectionItem,
}: {
  message: ThreadChatMessageReference;
  selection?: string;
  onItem?: (item: ExperimentalMessageAction | null) => void;
  onSelectionItem?: (item: ExperimentalMessageAction | null) => void;
}) {
  const data = aliceSpeakMessageAction.experimental_useData!({
    threadId: message.threadId,
  });
  const context = experimental_makeActionContext();
  const item = aliceSpeakMessageAction.experimental_item!({
    message,
    data,
    ...context,
    requestEdit: null,
  });
  const selectionItem =
    selection === undefined
      ? null
      : aliceSpeakMessageAction.experimental_selectionItem!({
          message,
          data,
          ...context,
          requestEdit: null,
          selection: { text: selection, markdown: selection },
        });
  onItem?.(item);
  onSelectionItem?.(selectionItem);
  return <div data-testid="message-action">{item ? item.label : "hidden"}</div>;
}

describe("слоты голосовых уведомлений", () => {
  it("регистрирует действия тредов, сообщений и композера", () => {
    expect(app.threadActions.map((action) => action.id)).toEqual([
      "alice-notify-header",
      "alice-notify-menu",
    ]);
    expect(app.messageActions.map((action) => action.id)).toContain(
      "alice-speak",
    );
    const composer = app.composerCustomizations.find(
      (entry) => entry.id === "alice-notify",
    );
    expect(composer?.scopes).toEqual(["thread"]);
    expect(composer?.actions?.[0]?.component).toBe(AliceComposerNotifyButton);
    expect(composer?.experimental_popups).toBeUndefined();
  });

  it("сокращает название Станции для шапки треда", () => {
    expect(
      shortStationLabel({
        id: "s1",
        name: "Яндекс Станция Макс в гостиной",
        roomName: "Гостиная",
        online: true,
      }),
    ).toBe("Гостиная");
    expect(
      shortStationLabel({
        id: "s2",
        name: "Очень длинное имя Станции на кухне",
        roomName: null,
        online: true,
      }),
    ).toHaveLength(18);
  });

  it("заголовочная кнопка показывает закреплённую Станцию и открывает попап", async () => {
    const calls: unknown[] = [];
    const captured: { current: PluginThreadAction | null } = { current: null };
    renderSlot(
      { component: ThreadActionProbe },
      {
        registration: aliceHeaderThreadAction,
        target: threadTarget("thr-voice"),
        onItem: (value: PluginThreadAction | null) => {
          captured.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () =>
            notifyStatesResponse({
              states: {
                "thr-voice": { enabled: true, stationId: "iot-station-1" },
              },
            }),
          setThreadNotify: (input: {
            threadId: string;
            enabled: boolean;
            stationId?: string;
          }) => {
            calls.push(input);
            return {
              ok: true,
              threadId: input.threadId,
              enabled: input.enabled,
              stationId: input.stationId ?? "iot-station-1",
            };
          },
        } as never,
      },
    );

    await waitFor(() => {
      expect(captured.current?.label).toBe("Алиса · Кухня");
    });
    expect(captured.current?.detail).toContain("Станция на кухне");
    expect(captured.current?.detail).toContain("сменить Станцию");

    // Без смонтированной кнопки композера — фолбэк на toggleThread.
    await act(async () => {
      await captured.current?.run({ requestRename: () => {} });
    });
    await waitFor(() => {
      expect(calls).toContainEqual({ threadId: "thr-voice", enabled: false });
    });
  });

  it("заголовочная кнопка открывает компактный Popover у кнопки «Я»", async () => {
    const calls: unknown[] = [];
    const captured: { current: PluginThreadAction | null } = { current: null };
    renderSlot(
      {
        component: () => (
          <>
            <ThreadActionProbe
              registration={aliceHeaderThreadAction}
              target={threadTarget("thr-voice")}
              onItem={(value: PluginThreadAction | null) => {
                captured.current = value;
              }}
            />
            <AliceComposerNotifyButton />
          </>
        ),
      },
      {},
      {
        composer: { scope: threadComposer.scope },
        rpc: {
          getThreadNotifyStates: () =>
            notifyStatesResponse({
              states: {
                "thr-voice": { enabled: true, stationId: "iot-station-1" },
              },
            }),
          setThreadNotify: (input: {
            threadId: string;
            enabled: boolean;
            stationId?: string;
          }) => {
            calls.push(input);
            return {
              ok: true,
              threadId: input.threadId,
              enabled: input.enabled,
              stationId: input.stationId ?? "iot-station-1",
            };
          },
        } as never,
      },
    );

    await waitFor(() => {
      expect(captured.current?.label).toBe("Алиса · Кухня");
    });
    expect(
      screen.queryByRole("listbox", { name: "Станция для озвучки треда" }),
    ).toBeNull();

    await act(async () => {
      await captured.current?.run({ requestRename: () => {} });
    });

    await waitFor(() => {
      expect(
        screen.getByRole("listbox", { name: "Станция для озвучки треда" }),
      ).toBeTruthy();
    });
    // Открыли попап без прямого setThreadNotify.
    expect(calls).toEqual([]);
  });

  it("заголовочная кнопка без композера переключает тред", async () => {
    const calls: unknown[] = [];
    const captured: { current: PluginThreadAction | null } = { current: null };
    renderSlot(
      { component: ThreadActionProbe },
      {
        registration: aliceHeaderThreadAction,
        target: threadTarget("thr-voice"),
        onItem: (value: PluginThreadAction | null) => {
          captured.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () =>
            notifyStatesResponse({
              states: {
                "thr-voice": { enabled: true, stationId: "iot-station-1" },
              },
            }),
          setThreadNotify: (input: {
            threadId: string;
            enabled: boolean;
            stationId?: string;
          }) => {
            calls.push(input);
            return {
              ok: true,
              threadId: input.threadId,
              enabled: input.enabled,
              stationId: input.stationId ?? "iot-station-1",
            };
          },
        } as never,
      },
    );

    await waitFor(() => {
      expect(captured.current?.label).toBe("Алиса · Кухня");
    });

    await act(async () => {
      await captured.current?.run({ requestRename: () => {} });
    });
    await waitFor(() => {
      expect(calls).toContainEqual({
        threadId: "thr-voice",
        enabled: false,
      });
    });
  });

  it("пункты меню треда выбирают Станцию", async () => {
    const calls: unknown[] = [];
    const captured: { current: PluginThreadAction | null } = { current: null };
    renderSlot(
      { component: ThreadActionProbe },
      {
        registration: aliceMenuThreadAction,
        target: threadTarget("thr-voice"),
        onItem: (value: PluginThreadAction | null) => {
          captured.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () =>
            notifyStatesResponse({
              states: {
                "thr-voice": { enabled: true, stationId: "iot-station-1" },
              },
            }),
          setThreadNotify: (input: {
            threadId: string;
            enabled: boolean;
            stationId?: string;
          }) => {
            calls.push(input);
            return {
              ok: true,
              threadId: input.threadId,
              enabled: input.enabled,
              stationId: input.stationId ?? "iot-station-1",
            };
          },
        } as never,
      },
    );

    await waitFor(() => {
      expect(
        captured.current?.choices?.items.map((choice) => choice.id),
      ).toContain("station:iot-station-1");
    });
    expect(
      captured.current?.choices?.items.map((choice) => choice.id),
    ).not.toContain("station:iot-station-2");
    expect(captured.current?.choices?.items).toContainEqual(
      expect.objectContaining({
        id: "default",
        label: "По умолчанию (Станция на кухне)",
        selected: true,
      }),
    );
    expect(captured.current?.choices?.items).toContainEqual(
      expect.objectContaining({
        id: "station:iot-station-1",
        label: "Станция на кухне · Кухня",
      }),
    );

    await act(async () => {
      await captured.current?.run({
        value: "station:iot-station-1",
        requestRename: () => {},
      });
    });
    await waitFor(() => {
      expect(calls).toContainEqual({
        threadId: "thr-voice",
        enabled: true,
        stationId: "iot-station-1",
      });
    });
  });

  it("меню треда не предлагает оффлайн-Станцию по умолчанию", async () => {
    const captured: { current: PluginThreadAction | null } = { current: null };
    renderSlot(
      { component: ThreadActionProbe },
      {
        registration: aliceMenuThreadAction,
        target: threadTarget("thr-voice"),
        onItem: (value: PluginThreadAction | null) => {
          captured.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () =>
            notifyStatesResponse({
              stationId: "iot-station-2",
              states: {
                "thr-voice": { enabled: false, stationId: "iot-station-2" },
              },
            }),
        } as never,
      },
    );

    await waitFor(() => {
      expect(
        captured.current?.choices?.items.map((choice) => choice.id),
      ).toContain("station:iot-station-1");
    });
    const ids = captured.current?.choices?.items.map((choice) => choice.id);
    expect(ids).not.toContain("default");
    expect(ids).not.toContain("station:iot-station-2");
  });

  it("кнопка композера скрыта без Quasar и открывает Popover", async () => {
    const calls: unknown[] = [];
    const baseOptions = {
      composer: threadComposer,
      rpc: {
        getThreadNotifyStates: () =>
          notifyStatesResponse({
            states: {
              "thr-voice": { enabled: true, stationId: "iot-station-1" },
            },
          }),
        setThreadNotify: (input: {
          threadId: string;
          enabled: boolean;
          stationId?: string;
        }) => {
          calls.push(input);
          return {
            ok: true,
            threadId: input.threadId,
            enabled: input.enabled,
            stationId: input.stationId ?? "iot-station-1",
          };
        },
      } as never,
    };

    renderSlot({ component: AliceComposerNotifyButton }, {}, baseOptions);
    const button = await screen.findByRole("button", {
      name: "Озвучка на Алисе",
    });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("title")).toBe(
      "Озвучка: Станция на кухне (Кухня) — нажмите, чтобы выбрать Станцию",
    );

    fireEvent.click(button);
    await waitFor(() => {
      expect(
        screen.getByRole("listbox", { name: "Станция для озвучки треда" }),
      ).toBeTruthy();
    });
    expect(calls).toEqual([]);

    cleanup();
    renderSlot({ component: AliceComposerNotifyButton }, {}, {
      ...baseOptions,
      rpc: {
        getThreadNotifyStates: () =>
          notifyStatesResponse({ quasarConfigured: false }),
      } as never,
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Озвучка на Алисе" }),
      ).toBeNull();
    });
  });

  it("Popover показывает только онлайн-Станции и выбирает одну из них", async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    renderSlot({ component: AliceComposerNotifyButton }, {}, {
      composer: threadComposer,
      rpc: {
        getThreadNotifyStates: () =>
          notifyStatesResponse({
            states: {
              "thr-voice": { enabled: true, stationId: "iot-station-2" },
            },
          }),
        setThreadNotify: (input: {
          threadId: string;
          enabled: boolean;
          stationId?: string;
        }) => {
          calls.push({ method: "setThreadNotify", input });
          return {
            ok: true,
            threadId: input.threadId,
            enabled: input.enabled,
            stationId: input.stationId ?? "iot-station-1",
          };
        },
        setNotifySettings: (input: { replyMode?: string }) => {
          calls.push({ method: "setNotifySettings", input });
          return {
            ok: true,
            notify: { ...EMPTY_NOTIFY, replyMode: input.replyMode ?? "summary" },
          };
        },
      } as never,
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Озвучка на Алисе" }),
    );
    expect(await screen.findByText("Озвучка этого треда")).toBeTruthy();
    expect(
      screen.getByRole("listbox", { name: "Станция для озвучки треда" }),
    ).toBeTruthy();
    expect(screen.getByRole("option", { name: /Выкл/ })).toBeTruthy();
    expect(screen.getByText("по умолч.")).toBeTruthy();

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[1]?.textContent).toContain("Станция на кухне");
    expect(screen.queryByText(/Колонка в спальне/)).toBeNull();
    expect(screen.queryByText("оффлайн")).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: /Станция на кухне/ }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "setThreadNotify",
        input: {
          threadId: "thr-voice",
          enabled: true,
          stationId: "iot-station-1",
        },
      });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("listbox", { name: "Станция для озвучки треда" }),
      ).toBeNull();
    });
  });

  it("Popover выключает озвучку и переключает формат", async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    renderSlot({ component: AliceComposerNotifyButton }, {}, {
      composer: threadComposer,
      rpc: {
        getThreadNotifyStates: () =>
          notifyStatesResponse({
            states: {
              "thr-voice": { enabled: true, stationId: "iot-station-1" },
            },
          }),
        setThreadNotify: (input: {
          threadId: string;
          enabled: boolean;
          stationId?: string;
        }) => {
          calls.push({ method: "setThreadNotify", input });
          return {
            ok: true,
            threadId: input.threadId,
            enabled: input.enabled,
            stationId: input.stationId ?? "iot-station-1",
          };
        },
        setNotifySettings: (input: { replyMode?: string }) => {
          calls.push({ method: "setNotifySettings", input });
          return {
            ok: true,
            notify: { ...EMPTY_NOTIFY, replyMode: input.replyMode ?? "summary" },
          };
        },
      } as never,
    });

    const trigger = await screen.findByRole("button", {
      name: "Озвучка на Алисе",
    });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: /Выкл/ }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "setThreadNotify",
        input: { threadId: "thr-voice", enabled: false },
      });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("listbox", { name: "Станция для озвучки треда" }),
      ).toBeNull();
    });

    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("button", { name: "Статус", pressed: false }),
    );
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "setNotifySettings",
        input: { replyMode: "status" },
      });
    });
  });

  it("Popover выбирает пункт с клавиатуры и закрывается по Escape", async () => {
    const calls: unknown[] = [];
    renderSlot({ component: AliceComposerNotifyButton }, {}, {
      composer: threadComposer,
      rpc: {
        getThreadNotifyStates: () => notifyStatesResponse(),
        setThreadNotify: (input: {
          threadId: string;
          enabled: boolean;
          stationId?: string;
        }) => {
          calls.push(input);
          return {
            ok: true,
            threadId: input.threadId,
            enabled: input.enabled,
            stationId: input.stationId ?? "iot-station-1",
          };
        },
      } as never,
    });

    const trigger = await screen.findByRole("button", {
      name: "Озвучка на Алисе",
    });
    fireEvent.click(trigger);
    const listbox = await screen.findByRole("listbox", {
      name: "Станция для озвучки треда",
    });
    fireEvent.keyDown(listbox.parentElement!, { key: "ArrowDown" });
    fireEvent.keyDown(listbox.parentElement!, { key: "Enter" });

    await waitFor(() => {
      expect(calls).toContainEqual({
        threadId: "thr-voice",
        enabled: true,
        stationId: "iot-station-1",
      });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("listbox", { name: "Станция для озвучки треда" }),
      ).toBeNull();
    });

    fireEvent.click(trigger);
    const reopened = await screen.findByRole("listbox", {
      name: "Станция для озвучки треда",
    });
    fireEvent.keyDown(reopened.parentElement!, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("listbox", { name: "Станция для озвучки треда" }),
      ).toBeNull();
    });
  });

  it("Popover содержит все 4 режима и сохраняет chunks и llm", async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    renderSlot({ component: AliceComposerNotifyButton }, {}, {
      composer: threadComposer,
      rpc: {
        getThreadNotifyStates: () =>
          notifyStatesResponse({
            states: {
              "thr-voice": { enabled: true, stationId: "iot-station-1" },
            },
          }),
        setNotifySettings: (input: { replyMode?: string }) => {
          calls.push({ method: "setNotifySettings", input });
          return {
            ok: true,
            notify: { ...EMPTY_NOTIFY, replyMode: input.replyMode ?? "summary" },
          };
        },
      } as never,
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Озвучка на Алисе" }),
    );
    const group = await screen.findByRole("group", { name: "Формат озвучки" });
    const labels = within(group)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(labels).toEqual(["Кратко", "Чанки", "LLM", "Статус"]);

    fireEvent.click(within(group).getByRole("button", { name: "Чанки" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "setNotifySettings",
        input: { replyMode: "chunks" },
      });
    });

    fireEvent.click(within(group).getByRole("button", { name: "LLM" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "setNotifySettings",
        input: { replyMode: "llm" },
      });
    });
  });

  it("Popover скрывает оффлайн-Станции и пишет, если онлайн нет", async () => {
    renderSlot({ component: AliceComposerNotifyButton }, {}, {
      composer: threadComposer,
      rpc: {
        getThreadNotifyStates: () => ({
          ...notifyStatesResponse(),
          stations: threadNotifyStations.filter((item) => !item.online),
        }),
      } as never,
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Озвучка на Алисе" }),
    );
    expect(
      await screen.findByText("Нет доступных онлайн-Станций"),
    ).toBeTruthy();
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain("Выкл");
  });

  it("настройки показывают поля LLM и сохраняют их", async () => {
    const calls: Partial<NotifySettings>[] = [];
    let notifyState: NotifySettings = { ...EMPTY_NOTIFY };
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          quasarConfigured: true,
          quasarRealtime: true,
          glagolLocal: true,
        }),
        getStations: () => ({
          quasarConfigured: true,
          realtimeConnected: false,
          stations: [station],
          notify: EMPTY_NOTIFY,
          error: null,
        }),
        setNotifySettings: (input: Partial<NotifySettings>) => {
          calls.push(input);
          notifyState = { ...notifyState, ...input };
          return { ok: true, notify: notifyState };
        },
      } as never,
    });

    await screen.findByLabelText("Что озвучивать в ответе");
    expect(screen.queryByLabelText("LLM Base URL")).toBeNull();

    fireEvent.change(screen.getByLabelText("Что озвучивать в ответе"), {
      target: { value: "llm" },
    });
    await waitFor(() => {
      expect(calls).toContainEqual({ replyMode: "llm" });
    });

    const baseUrl = await screen.findByLabelText("LLM Base URL");
    const model = await screen.findByLabelText("LLM Модель");
    fireEvent.change(baseUrl, { target: { value: "https://llm.example.com/v1" } });
    fireEvent.blur(baseUrl);
    await waitFor(() => {
      expect(calls).toContainEqual({
        llmBaseUrl: "https://llm.example.com/v1",
        llmModel: "",
      });
    });

    fireEvent.change(model, { target: { value: "model-1" } });
    fireEvent.blur(model);
    await waitFor(() => {
      expect(calls).toContainEqual({
        llmBaseUrl: "https://llm.example.com/v1",
        llmModel: "model-1",
      });
    });
  });

  it("селект настроек не показывает оффлайн-Станции", async () => {
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          quasarConfigured: true,
          quasarRealtime: true,
          glagolLocal: true,
        }),
        getStations: () => ({
          quasarConfigured: true,
          realtimeConnected: false,
          stations: [
            station,
            { ...station, id: "iot-station-2", name: "Колонка в спальне", online: false },
          ],
          notify: EMPTY_NOTIFY,
          error: null,
        }),
      } as never,
    });

    const select = await screen.findByLabelText("Станция для уведомлений");
    expect(within(select).queryByText(/Колонка в спальне/)).toBeNull();
    expect(within(select).getByText(/Станция на кухне/)).toBeTruthy();
  });

  it("действие сообщения скрыто для пользователя и незавершённого ответа", async () => {
    const item: { current: ExperimentalMessageAction | null } = {
      current: null,
    };
    const slot = renderSlot(
      { component: MessageActionProbe },
      {
        message: threadMessage({ role: "user" }),
        onItem: (value: ExperimentalMessageAction | null) => {
          item.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () => notifyStatesResponse(),
        } as never,
      },
    );
    await waitFor(() => {
      expect(
        slot.inspection.rpcCalls.some(
          (call) => call.method === "getThreadNotifyStates",
        ),
      ).toBe(true);
    });
    expect(screen.getByTestId("message-action").textContent).toBe("hidden");
    expect(item.current).toBeNull();

    cleanup();
    renderSlot(
      { component: MessageActionProbe },
      {
        message: threadMessage({ experimental_settled: false }),
        onItem: (value: ExperimentalMessageAction | null) => {
          item.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () => notifyStatesResponse(),
        } as never,
      },
    );
    await waitFor(() => {
      expect(screen.getByTestId("message-action").textContent).toBe("hidden");
    });
    expect(item.current).toBeNull();
  });

  it("озвучивает ответ и выделение через speakMessage", async () => {
    const calls: unknown[] = [];
    const item: { current: ExperimentalMessageAction | null } = {
      current: null,
    };
    const selectionItem: { current: ExperimentalMessageAction | null } = {
      current: null,
    };
    renderSlot(
      { component: MessageActionProbe },
      {
        message: threadMessage(),
        selection: "Выбранный фрагмент",
        onItem: (value: ExperimentalMessageAction | null) => {
          item.current = value;
        },
        onSelectionItem: (value: ExperimentalMessageAction | null) => {
          selectionItem.current = value;
        },
      },
      {
        rpc: {
          getThreadNotifyStates: () => notifyStatesResponse(),
          speakMessage: (input: { text: string; threadId?: string }) => {
            calls.push(input);
            return { ok: true, spokenText: input.text };
          },
        } as never,
      },
    );

    await waitFor(() => {
      expect(screen.getByTestId("message-action").textContent).toBe(
        "Озвучить на Алисе",
      );
    });
    expect(selectionItem.current).not.toBeNull();

    const confirm = vi.fn();
    await act(async () => {
      await item.current?.run({ invokedFrom: "button", confirm });
    });
    await waitFor(() => {
      expect(calls).toContainEqual({ text: "**Готово**", threadId: "thr-voice" });
    });
    expect(confirm).toHaveBeenCalledTimes(1);

    await act(async () => {
      await selectionItem.current?.run({ invokedFrom: "selection", confirm });
    });
    await waitFor(() => {
      expect(calls).toContainEqual({
        text: "Выбранный фрагмент",
        threadId: "thr-voice",
      });
    });
  });
});

describe("настройки голосового webhook", () => {
  const dialogSettings: DialogSettings = {
    enabled: true,
    allowedUserId: "",
    skillId: "",
    webhookPath: "/api/v1/plugins/alice-smart-home/http/alice-dialog",
    lastThreadId: "thr-voice",
    lastThreadTitle: "Голос",
    lastSeenUserId: "yandex-user-1",
  };

  function renderDialogSettings(overrides: {
    dialog?: Partial<DialogSettings>;
    calls?: unknown[];
  } = {}): unknown[] {
    const calls = overrides.calls ?? [];
    let state = { ...dialogSettings, ...overrides.dialog };
    renderSlot(settingsSection, {}, {
      rpc: {
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 15,
          showOtherDevices: true,
          hideOfflineDevices: true,
          hideSensors: true,
          quasarConfigured: true,
          quasarRealtime: true,
          glagolLocal: true,
        }),
        getStations: () => ({
          quasarConfigured: true,
          realtimeConnected: false,
          stations: [station],
          notify: EMPTY_NOTIFY,
          error: null,
        }),
        getDialogSettings: () => state,
        setDialogSettings: (input: {
          enabled?: boolean;
          allowedUserId?: string;
          skillId?: string;
        }) => {
          calls.push(input);
          state = { ...state, ...input };
          return { ok: true, dialog: state };
        },
      } as never,
    });
    return calls;
  }

  it("показывает блок, путь webhook и активный тред", async () => {
    renderDialogSettings();

    expect(await screen.findByText("Голосовой ответ от Алисы (Яндекс Диалоги)")).toBeTruthy();
    expect(
      await screen.findByLabelText("Принимать голосовые команды через webhook"),
    ).toHaveProperty("checked", true);
    expect(
      screen.getByText("/api/v1/plugins/alice-smart-home/http/alice-dialog"),
    ).toBeTruthy();
    expect(screen.getByText("Активный тред: Голос")).toBeTruthy();
  });

  it("привязывает последний user_id одним кликом", async () => {
    const calls = renderDialogSettings();

    fireEvent.click(
      await screen.findByRole("button", { name: "Привязать последний user_id" }),
    );
    await waitFor(() => {
      expect(calls).toContainEqual({ allowedUserId: "yandex-user-1" });
    });
  });

  it("сохраняет user_id и skill id", async () => {
    const calls = renderDialogSettings({ dialog: { lastSeenUserId: null } });

    fireEvent.change(await screen.findByLabelText("Разрешённый user_id Яндекса"), {
      target: { value: " yandex-user-2 " },
    });
    fireEvent.change(screen.getByLabelText("Skill ID навыка"), {
      target: { value: "skill-2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => {
      expect(calls).toContainEqual({
        allowedUserId: "yandex-user-2",
        skillId: "skill-2",
      });
    });
    expect(
      screen.queryByRole("button", { name: "Привязать последний user_id" }),
    ).toBeNull();
  });
});
