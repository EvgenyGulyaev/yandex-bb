import type {
  DeviceCategory,
  SmartHomeCapability,
  SmartHomeDevice,
  SmartHomeGroup,
  SmartHomeProperty,
  SmartHomeScenario,
  SmartHomeSnapshot,
} from "../shared/schema";

export const SCENE_LABELS: Record<string, string> = {
  reading: "Чтение",
  night: "Ночь",
  party: "Вечеринка",
  alarm: "Тревога",
  romance: "Романтика",
  sunset: "Закат",
  sunrise: "Рассвет",
  rest: "Отдых",
  fantasy: "Фантазия",
  movie: "Кино",
  candle: "Свеча",
};

export function sceneLabel(scene: string): string {
  return SCENE_LABELS[scene] ?? scene;
}

export function isInternalHelperScenario(
  scenario: Pick<SmartHomeScenario, "name">,
): boolean {
  return /^BB [0-9a-f]{8}$/iu.test(scenario.name.trim());
}

export function categoryIcon(category: DeviceCategory): string {
  switch (category) {
    case "light":
      return "Lightbulb";
    case "socket":
      return "Plug";
    case "switch":
      return "Power";
    default:
      return "Cpu";
  }
}

const PROPERTY_LABELS: Record<string, { label: string; unit: string | null }> = {
  power: { label: "Мощность", unit: "Вт" },
  voltage: { label: "Напряжение", unit: "В" },
  amperage: { label: "Ток", unit: "А" },
  temperature: { label: "Температура", unit: "°C" },
  humidity: { label: "Влажность", unit: "%" },
  battery_level: { label: "Батарея", unit: "%" },
  co2_level: { label: "CO₂", unit: "ppm" },
  pm2p5_density: { label: "PM2.5", unit: "мкг/м³" },
  water_level: { label: "Вода", unit: "%" },
  illuminance: { label: "Освещённость", unit: "лк" },
};

export function propertyLabel(instance: string): string {
  return PROPERTY_LABELS[instance]?.label ?? instance;
}

export function propertyUnit(instance: string, fallback: string | null): string | null {
  return PROPERTY_LABELS[instance]?.unit ?? fallback;
}

export function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 10) / 10);
}

export function capabilityOf<K extends SmartHomeCapability["kind"]>(
  capabilities: SmartHomeCapability[],
  kind: K,
): Extract<SmartHomeCapability, { kind: K }> | undefined {
  return capabilities.find(
    (capability): capability is Extract<SmartHomeCapability, { kind: K }> =>
      capability.kind === kind,
  );
}

export function isCapabilitiesActive(capabilities: SmartHomeCapability[]): boolean {
  return capabilityOf(capabilities, "on_off")?.on === true;
}

export type DeviceTone = "neutral" | "amber" | "emerald" | "primary";

export function deviceTone(
  category: DeviceCategory,
  isOn: boolean,
): DeviceTone {
  if (!isOn) return "neutral";
  if (category === "light") return "amber";
  if (category === "socket" || category === "switch") return "emerald";
  return "primary";
}

export function isOfflineDevice(
  device: Pick<SmartHomeDevice, "connectionState">,
): boolean {
  return device.connectionState === "offline";
}

export function isSensorDevice(device: Pick<SmartHomeDevice, "type">): boolean {
  return (
    device.type === "devices.types.sensor" ||
    device.type.startsWith("devices.types.sensor.")
  );
}

export function primaryHouseholdId(
  snapshot: Pick<SmartHomeSnapshot, "households" | "devices">,
): string {
  if (snapshot.households.length <= 1) return "all";
  const counts = new Map<string, number>();
  for (const household of snapshot.households) {
    counts.set(household.id, 0);
  }
  for (const device of snapshot.devices) {
    if (device.householdId === null) continue;
    const current = counts.get(device.householdId);
    if (current === undefined) continue;
    counts.set(device.householdId, current + 1);
  }
  let best = snapshot.households[0]!;
  let bestCount = counts.get(best.id) ?? 0;
  for (const household of snapshot.households) {
    const count = counts.get(household.id) ?? 0;
    if (count > bestCount) {
      best = household;
      bestCount = count;
    }
  }
  return best.id;
}

export function formatPropertyValue(property: SmartHomeProperty): string {
  const unit = propertyUnit(property.instance, property.unit);
  const suffix = unit === null ? "" : ` ${unit}`;
  if (typeof property.value === "number") {
    return `${formatNumber(property.value)}${suffix}`;
  }
  return `${property.value ?? "—"}${suffix}`;
}

const SUMMARY_PROPERTY_PRIORITY = [
  "power",
  "temperature",
  "humidity",
  "voltage",
  "amperage",
  "battery_level",
  "co2_level",
  "illuminance",
];

function primaryProperty(properties: SmartHomeProperty[]): SmartHomeProperty | null {
  const visible = properties.filter((property) => property.value !== null);
  for (const instance of SUMMARY_PROPERTY_PRIORITY) {
    const match = visible.find((property) => property.instance === instance);
    if (match !== undefined) return match;
  }
  return visible[0] ?? null;
}

export function formatDeviceSummary(
  device: Pick<SmartHomeDevice, "capabilities" | "properties"> & {
    connectionState?: SmartHomeDevice["connectionState"];
  },
): string {
  if (device.connectionState === "offline") return "Не в сети";
  const { capabilities } = device;
  const onOff = capabilityOf(capabilities, "on_off");
  if (onOff === undefined) {
    const property = primaryProperty(device.properties);
    return property === null ? "Без управления" : formatPropertyValue(property);
  }
  if (onOff.on === null) return "Состояние неизвестно";
  if (onOff.on !== true) return "Выключено";

  const parts: string[] = ["Вкл"];
  const brightness = capabilityOf(capabilities, "brightness");
  if (brightness?.value !== null && brightness?.value !== undefined) {
    parts.push(`${Math.round(brightness.value)}%`);
  }
  const temperature = capabilityOf(capabilities, "temperature_k");
  if (temperature?.value !== null && temperature?.value !== undefined) {
    parts.push(`${Math.round(temperature.value)} K`);
  }

  const property = primaryProperty(device.properties);
  if (property !== null) parts.push(formatPropertyValue(property));

  return parts.join(" · ");
}

export function capabilityColor(capabilities: SmartHomeCapability[]): number | null {
  const rgb = capabilityOf(capabilities, "color_rgb");
  if (rgb?.value !== null && rgb?.value !== undefined) return rgb.value;
  const hsv = capabilityOf(capabilities, "color_hsv");
  if (hsv?.value !== null && hsv?.value !== undefined) {
    return hsvToRgb(hsv.value.h, hsv.value.s, hsv.value.v);
  }
  return null;
}

export function groupCapabilities(
  group: SmartHomeGroup,
  devices: SmartHomeDevice[],
): SmartHomeCapability[] {
  if (group.capabilities.length > 0) return group.capabilities;
  const merged = new Map<SmartHomeCapability["kind"], SmartHomeCapability>();
  for (const deviceId of group.deviceIds) {
    const device = devices.find((candidate) => candidate.id === deviceId);
    if (device === undefined) continue;
    for (const capability of device.capabilities) {
      if (!merged.has(capability.kind)) merged.set(capability.kind, capability);
    }
  }
  return [...merged.values()];
}

export const COLOR_PRESETS: Array<{ label: string; rgb: number }> = [
  { label: "Тёплый", rgb: 0xffd9a0 },
  { label: "Холодный", rgb: 0xd6e8ff },
  { label: "Красный", rgb: 0xff3b30 },
  { label: "Оранжевый", rgb: 0xff9500 },
  { label: "Жёлтый", rgb: 0xffe14d },
  { label: "Зелёный", rgb: 0x34c759 },
  { label: "Голубой", rgb: 0x32d1f5 },
  { label: "Синий", rgb: 0x2f6bff },
  { label: "Фиолетовый", rgb: 0xaf52de },
];

export function rgbToHex(rgb: number): string {
  return `#${(rgb & 0xffffff).toString(16).padStart(6, "0")}`;
}

export function hexToRgb(hex: string): number {
  const normalized = hex.replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/iu.test(normalized)) return 0xffffff;
  return Number.parseInt(normalized, 16) & 0xffffff;
}

export function rgbToHsv(rgb: number): { h: number; s: number; v: number } {
  const r = ((rgb >> 16) & 0xff) / 255;
  const g = ((rgb >> 8) & 0xff) / 255;
  const b = (rgb & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : delta / max;
  return {
    h: Math.round(h),
    s: Math.round(s * 100),
    v: Math.round(max * 100),
  };
}

export function hsvToRgb(h: number, s: number, v: number): number {
  const saturation = s / 100;
  const value = v / 100;
  const c = value * saturation;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = value - c;
  let rgb: [number, number, number];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const [r, g, b] = rgb.map((channel) => Math.round((channel + m) * 255)) as [
    number,
    number,
    number,
  ];
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

export function temperatureAtK(_value: number, _min: number, _max: number): string {
  return "linear-gradient(to right, #ffb45c 0%, #fff4e0 50%, #cde8ff 100%)";
}
