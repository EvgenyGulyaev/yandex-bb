import { describe, expect, it } from "vitest";
import {
  COLOR_PRESETS,
  capabilityColor,
  capabilityOf,
  deviceTone,
  formatDeviceSummary,
  hexToRgb,
  hsvToRgb,
  isCapabilitiesActive,
  isInternalHelperScenario,
  isOfflineDevice,
  isSensorDevice,
  primaryHouseholdId,
  rgbToHex,
  rgbToHsv,
  sceneLabel,
  temperatureAtK,
} from "../src/ui/format";
import { scenarioIcon } from "../src/ui/ScenarioGrid";
import { applyActions } from "../src/ui/optimistic";
import type { SmartHomeCapability, SmartHomeDevice } from "../src/shared/schema";

describe("format", () => {
  it("переводит названия сцен и оставляет неизвестные как есть", () => {
    expect(sceneLabel("reading")).toBe("Чтение");
    expect(sceneLabel("unknown-scene")).toBe("unknown-scene");
  });

  it("распознаёт служебные сценарии BB", () => {
    expect(isInternalHelperScenario({ name: "BB 0e4a7407" })).toBe(true);
    expect(isInternalHelperScenario({ name: "  BB 0E4A7407  " })).toBe(true);
    expect(isInternalHelperScenario({ name: "Доброе утро" })).toBe(false);
    expect(isInternalHelperScenario({ name: "BB 12345" })).toBe(false);
    expect(isInternalHelperScenario({ name: "BB 123456789" })).toBe(false);
  });

  it("конвертирует RGB и HEX", () => {
    expect(rgbToHex(0x112233)).toBe("#112233");
    expect(hexToRgb("#112233")).toBe(0x112233);
    expect(hexToRgb("bad")).toBe(0xffffff);
  });

  it("конвертирует RGB <-> HSV", () => {
    expect(rgbToHsv(0xff0000)).toEqual({ h: 0, s: 100, v: 100 });
    expect(rgbToHsv(0x00ff00)).toEqual({ h: 120, s: 100, v: 100 });
    expect(hsvToRgb(120, 100, 100)).toBe(0x00ff00);
    expect(hsvToRgb(0, 0, 0)).toBe(0x000000);
  });

  it("отдаёт корректный многоступенчатый градиент", () => {
    const gradient = temperatureAtK(4000, 2700, 6500);
    expect(gradient.startsWith("linear-gradient(to right,")).toBe(true);
    expect(gradient.match(/\d+%/gu)?.length).toBe(3);
    expect(gradient).not.toContain("rgb()");
  });

  it("содержит девять цветовых пресетов", () => {
    expect(COLOR_PRESETS).toHaveLength(9);
  });
});

describe("formatDeviceSummary", () => {
  it("собирает компактный статус включённой лампы", () => {
    expect(
      formatDeviceSummary({
        capabilities: [
          { kind: "on_off", retrievable: true, split: false, on: true },
          { kind: "brightness", retrievable: true, value: 40, min: 1, max: 100, precision: 1 },
          {
            kind: "temperature_k",
            retrievable: true,
            value: 4000,
            min: 2700,
            max: 6500,
          },
        ],
        properties: [],
      }),
    ).toBe("Вкл · 40% · 4000 K");
  });

  it("добавляет главное показание датчика", () => {
    expect(
      formatDeviceSummary({
        capabilities: [{ kind: "on_off", retrievable: true, split: false, on: false }],
        properties: [{ instance: "power", kind: "float", value: 1234, unit: "watt" }],
      }),
    ).toBe("Выключено");
  });

  it("помечает устройство без переключателя", () => {
    expect(
      formatDeviceSummary({
        capabilities: [
          { kind: "range", instance: "humidity", retrievable: true, value: 40, min: 0, max: 100, precision: 1, unit: "%" },
        ],
        properties: [],
      }),
    ).toBe("Без управления");
  });

  it("добавляет показание датчика к включённому устройству", () => {
    expect(
      formatDeviceSummary({
        capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
        properties: [{ instance: "power", kind: "float", value: 42, unit: "watt" }],
      }),
    ).toBe("Вкл · 42 Вт");
  });

  it("явно подписывает включение без дополнительных параметров", () => {
    expect(
      formatDeviceSummary({
        capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
        properties: [],
      }),
    ).toBe("Вкл");
  });

  it("помечает неизвестное состояние переключателя", () => {
    expect(
      formatDeviceSummary({
        capabilities: [{ kind: "on_off", retrievable: true, split: false, on: null }],
        properties: [],
      }),
    ).toBe("Состояние неизвестно");
  });

  it("показывает «Не в сети» даже при устаревшем on: true", () => {
    expect(
      formatDeviceSummary({
        capabilities: [{ kind: "on_off", retrievable: true, split: false, on: true }],
        properties: [],
        connectionState: "offline",
      }),
    ).toBe("Не в сети");
  });
});

describe("цвет состояния", () => {
  it("выбирает тон по категории и активности", () => {
    expect(deviceTone("light", true)).toBe("amber");
    expect(deviceTone("socket", true)).toBe("emerald");
    expect(deviceTone("switch", true)).toBe("emerald");
    expect(deviceTone("other", true)).toBe("primary");
    expect(deviceTone("light", false)).toBe("neutral");
  });

  it("считает устройство оффлайн только при явном статусе", () => {
    expect(isOfflineDevice({ connectionState: "offline" })).toBe(true);
    expect(isOfflineDevice({ connectionState: "online" })).toBe(false);
    expect(isOfflineDevice({ connectionState: "unknown" })).toBe(false);
  });
});

describe("isSensorDevice", () => {
  it("распознаёт датчики по типу", () => {
    expect(isSensorDevice({ type: "devices.types.sensor" })).toBe(true);
    expect(isSensorDevice({ type: "devices.types.sensor.motion" })).toBe(true);
    expect(isSensorDevice({ type: "devices.types.light" })).toBe(false);
  });
});

function deviceFixture(id: string, householdId: string | null): SmartHomeDevice {
  return {
    id,
    name: id,
    type: "devices.types.light",
    category: "light",
    roomId: null,
    householdId,
    groupIds: [],
    capabilities: [],
    properties: [],
    lastUpdated: null,
    connectionState: "online",
  };
}

describe("primaryHouseholdId", () => {
  it("возвращает all для 0 и 1 дома", () => {
    expect(primaryHouseholdId({ households: [], devices: [] })).toBe("all");
    expect(
      primaryHouseholdId({
        households: [{ id: "hh", name: "Дом" }],
        devices: [deviceFixture("a", "hh")],
      }),
    ).toBe("all");
  });

  it("выбирает дом с наибольшим числом устройств", () => {
    expect(
      primaryHouseholdId({
        households: [
          { id: "hh1", name: "Дом 1" },
          { id: "hh2", name: "Дом 2" },
        ],
        devices: [
          deviceFixture("a", "hh1"),
          deviceFixture("b", "hh2"),
          deviceFixture("c", "hh2"),
        ],
      }),
    ).toBe("hh2");
  });

  it("при равенстве берёт первый по порядку", () => {
    expect(
      primaryHouseholdId({
        households: [
          { id: "hh1", name: "Дом 1" },
          { id: "hh2", name: "Дом 2" },
        ],
        devices: [deviceFixture("a", "hh1"), deviceFixture("b", "hh2")],
      }),
    ).toBe("hh1");
  });
});

describe("capabilityColor", () => {
  it("берёт RGB напрямую или конвертирует HSV", () => {
    expect(
      capabilityColor([
        { kind: "color_rgb", retrievable: true, value: 0x112233 },
      ]),
    ).toBe(0x112233);
    expect(
      capabilityColor([
        { kind: "color_hsv", retrievable: true, value: { h: 120, s: 100, v: 100 } },
      ]),
    ).toBe(0x00ff00);
    expect(capabilityColor([])).toBeNull();
  });
});

describe("isCapabilitiesActive", () => {
  it("активно только при on_off с on === true", () => {
    expect(
      isCapabilitiesActive([
        { kind: "on_off", retrievable: true, split: false, on: true },
      ]),
    ).toBe(true);
  });

  it("выключенное, неизвестное и отсутствующее on_off считаются неактивными", () => {
    expect(
      isCapabilitiesActive([
        { kind: "on_off", retrievable: true, split: false, on: false },
      ]),
    ).toBe(false);
    expect(
      isCapabilitiesActive([
        { kind: "on_off", retrievable: true, split: false, on: null },
      ]),
    ).toBe(false);
    expect(isCapabilitiesActive([])).toBe(false);
    expect(
      isCapabilitiesActive([
        { kind: "brightness", retrievable: true, value: 50, min: 1, max: 100, precision: 1 },
      ]),
    ).toBe(false);
  });
});

describe("scenarioIcon", () => {
  it("маппит lowercase-иконки Яндекса в Lucide-имена", () => {
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "sun" })).toBe("Sun");
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "home" })).toBe("Home");
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "moon" })).toBe("Moon");
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "alarm" })).toBe("Bell");
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "light" })).toBe(
      "Lightbulb",
    );
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "power" })).toBe("Power");
  });

  it("падает в Sparkles для неизвестной иконки и Play для активного", () => {
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: "weird" })).toBe("Sparkles");
    expect(scenarioIcon({ id: "1", name: "n", isActive: false, icon: null })).toBe("Sparkles");
    expect(scenarioIcon({ id: "1", name: "n", isActive: true, icon: "sun" })).toBe("Play");
  });
});

describe("оптимистичные обновления", () => {
  const capabilities: SmartHomeCapability[] = [
    { kind: "on_off", retrievable: true, split: false, on: false },
    { kind: "brightness", retrievable: true, value: 10, min: 1, max: 100, precision: 1 },
    { kind: "color_scene", retrievable: true, value: null, scenes: ["night"] },
  ];

  it("применяет on_off, brightness, scene", () => {
    const next = applyActions(capabilities, [
      { kind: "on_off", on: true },
      { kind: "brightness", value: 80 },
      { kind: "color_scene", scene: "night" },
    ]);
    expect(capabilityOf(next, "on_off")?.on).toBe(true);
    expect(capabilityOf(next, "brightness")?.value).toBe(80);
    expect(capabilityOf(next, "color_scene")?.value).toBe("night");
    expect(capabilityOf(capabilities, "on_off")?.on).toBe(false);
  });

  it("игнорирует действия для отсутствующих возможностей", () => {
    const next = applyActions(capabilities, [
      { kind: "temperature_k", value: 3000 },
      { kind: "mode", instance: "program", value: "eco" },
    ]);
    expect(next).toEqual(capabilities);
  });
});
