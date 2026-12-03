// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import type { SmartHomeSnapshot } from "../src/shared/schema";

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
    },
  ],
  scenarios: [
    { id: "scn-1", name: "Доброе утро", isActive: true, icon: null },
    { id: "scn-2", name: "Ночь", isActive: false, icon: null },
  ],
};

const favorites = { deviceIds: [], groupIds: [], scenarioIds: [] };

function renderDashboard(overrides: {
  snapshot?: SmartHomeSnapshot | null;
  deviceAction?: (input: { deviceId: string; actions: unknown[] }) => unknown;
  runScenario?: (input: { scenarioId: string }) => unknown;
  toggleFavorite?: (input: { kind: string; id: string }) => unknown;
} = {}): RenderedSlot {
  return renderSlot(panel, { subPath: "" }, {
    rpc: {
      getSnapshot: () => ({
        configured: overrides.snapshot === null ? false : true,
        snapshot: overrides.snapshot === undefined ? snapshot : overrides.snapshot,
        favorites,
        pollIntervalSec: 0,
        showOtherDevices: true,
        error: null,
      }),
      getStatus: () => ({
        configured: true,
        providerId: "yandex-official",
        pollIntervalSec: 0,
        showOtherDevices: true,
      }),
      testConnection: () => ({ ok: true, deviceCount: 2, scenarioCount: 2 }),
      deviceAction: (input: { deviceId: string; actions: unknown[] }) =>
        overrides.deviceAction?.(input) ?? { ok: true },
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

afterEach(() => {
  cleanup();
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
    renderDashboard();
    expect(await screen.findByText("Доброе утро")).toBeTruthy();
    expect(screen.getByText("Ночь")).toBeTruthy();
    expect(screen.getByText("Люстры кухни")).toBeTruthy();
    expect(screen.getAllByText("Люстра").length).toBeGreaterThan(0);
    expect(screen.getByText("Розетка чайника")).toBeTruthy();
    expect(screen.getByText("Яркость")).toBeTruthy();
    expect(screen.getByText("1234 Вт")).toBeTruthy();
  });

  it("переключает розетку через deviceAction", async () => {
    const calls: Array<{ deviceId: string; actions: unknown[] }> = [];
    renderDashboard({
      deviceAction: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    const card = (await screen.findByText("Розетка чайника")).closest("div")
      ?.parentElement?.parentElement as HTMLElement;
    const toggle = Array.from(card.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Включить"),
    )!;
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

  it("меняет яркость через deviceAction", async () => {
    const calls: Array<{ deviceId: string; actions: unknown[] }> = [];
    renderDashboard({
      deviceAction: (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    await screen.findByText("Люстра");
    const slider = screen.getByLabelText("Яркость");
    fireEvent.change(slider, { target: { value: "75" } });
    fireEvent.keyUp(slider, { key: "Enter" });

    await waitFor(() => {
      expect(calls).toEqual([
        { deviceId: "dev-light", actions: [{ kind: "brightness", value: 75 }] },
      ]);
    });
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
          error: null,
        }),
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 0,
          showOtherDevices: true,
        }),
        testConnection: () => ({ ok: true }),
        deviceAction: () => ({ ok: true }),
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
    renderDashboard();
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
    renderDashboard();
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
          error: "Сервис временно недоступен",
        }),
        getStatus: () => ({
          configured: true,
          providerId: "yandex-official",
          pollIntervalSec: 0,
          showOtherDevices: true,
        }),
        testConnection: () => ({ ok: false, error: "нет" }),
        deviceAction: () => ({ ok: true }),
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

    const checkbox = (await screen.findByLabelText("backlight")) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(calls).toEqual([
        { deviceId: "dev-relay", actions: [{ kind: "toggle", instance: "backlight", value: true }] },
      ]);
    });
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
});
