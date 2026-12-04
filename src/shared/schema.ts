import { z } from "zod";

export const providerFeaturesSchema = z.object({
  realtimePush: z.boolean(),
  stationTts: z.boolean(),
  stationCommands: z.boolean(),
  scenarios: z.boolean(),
  groups: z.boolean(),
});

export type ProviderFeatures = z.infer<typeof providerFeaturesSchema>;

export const smartHomeCapabilitySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("on_off"),
    retrievable: z.boolean(),
    split: z.boolean(),
    on: z.boolean().nullable(),
  }),
  z.object({
    kind: z.literal("brightness"),
    retrievable: z.boolean(),
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    precision: z.number(),
  }),
  z.object({
    kind: z.literal("temperature_k"),
    retrievable: z.boolean(),
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
  }),
  z.object({
    kind: z.literal("color_rgb"),
    retrievable: z.boolean(),
    value: z.number().int().min(0).max(0xffffff).nullable(),
  }),
  z.object({
    kind: z.literal("color_hsv"),
    retrievable: z.boolean(),
    value: z
      .object({
        h: z.number().min(0).max(360),
        s: z.number().min(0).max(100),
        v: z.number().min(0).max(100),
      })
      .nullable(),
  }),
  z.object({
    kind: z.literal("color_scene"),
    retrievable: z.boolean(),
    value: z.string().nullable(),
    scenes: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("range"),
    instance: z.string(),
    retrievable: z.boolean(),
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    precision: z.number(),
    unit: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("mode"),
    instance: z.string(),
    retrievable: z.boolean(),
    value: z.string().nullable(),
    modes: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("toggle"),
    instance: z.string(),
    retrievable: z.boolean(),
    value: z.boolean().nullable(),
  }),
]);

export type SmartHomeCapability = z.infer<typeof smartHomeCapabilitySchema>;

export const smartHomePropertySchema = z.object({
  instance: z.string(),
  kind: z.enum(["float", "event"]),
  value: z.union([z.number(), z.string()]).nullable(),
  unit: z.string().nullable(),
});

export type SmartHomeProperty = z.infer<typeof smartHomePropertySchema>;

export const deviceCategorySchema = z.enum(["light", "socket", "switch", "other"]);

export type DeviceCategory = z.infer<typeof deviceCategorySchema>;

export const householdSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export type Household = z.infer<typeof householdSchema>;

export const roomSchema = z.object({
  id: z.string(),
  name: z.string(),
  householdId: z.string().nullable(),
});

export type Room = z.infer<typeof roomSchema>;

export const connectionStateSchema = z.enum(["online", "offline", "unknown"]);

export type ConnectionState = z.infer<typeof connectionStateSchema>;

export const deviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  category: deviceCategorySchema,
  roomId: z.string().nullable(),
  householdId: z.string().nullable(),
  groupIds: z.array(z.string()),
  capabilities: z.array(smartHomeCapabilitySchema),
  properties: z.array(smartHomePropertySchema),
  lastUpdated: z.number().nullable(),
  connectionState: connectionStateSchema.default("unknown"),
});

export type SmartHomeDevice = z.infer<typeof deviceSchema>;

export const groupSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  category: deviceCategorySchema,
  householdId: z.string().nullable(),
  deviceIds: z.array(z.string()),
  capabilities: z.array(smartHomeCapabilitySchema),
});

export type SmartHomeGroup = z.infer<typeof groupSchema>;

export const scenarioSchema = z.object({
  id: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  icon: z.string().nullable(),
});

export type SmartHomeScenario = z.infer<typeof scenarioSchema>;

export const favoritesSchema = z.object({
  deviceIds: z.array(z.string()),
  groupIds: z.array(z.string()),
  scenarioIds: z.array(z.string()),
});

export type Favorites = z.infer<typeof favoritesSchema>;

export const smartHomeSnapshotSchema = z.object({
  providerId: z.string(),
  features: providerFeaturesSchema,
  fetchedAt: z.number(),
  households: z.array(householdSchema),
  rooms: z.array(roomSchema),
  groups: z.array(groupSchema),
  devices: z.array(deviceSchema),
  scenarios: z.array(scenarioSchema),
});

export type SmartHomeSnapshot = z.infer<typeof smartHomeSnapshotSchema>;

export const smartHomeActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("on_off"), on: z.boolean() }).strict(),
  z.object({ kind: z.literal("brightness"), value: z.number().min(0).max(100) }).strict(),
  z
    .object({
      kind: z.literal("temperature_k"),
      value: z.number().int().min(1000).max(10000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("color_rgb"),
      value: z.number().int().min(0).max(0xffffff),
    })
    .strict(),
  z
    .object({
      kind: z.literal("color_hsv"),
      h: z.number().int().min(0).max(360),
      s: z.number().int().min(0).max(100),
      v: z.number().int().min(0).max(100),
    })
    .strict(),
  z
    .object({ kind: z.literal("color_scene"), scene: z.string().min(1).max(64) })
    .strict(),
  z
    .object({
      kind: z.literal("range"),
      instance: z.string().min(1),
      value: z.number().finite(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("mode"),
      instance: z.string().min(1),
      value: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal("toggle"),
      instance: z.string().min(1),
      value: z.boolean(),
    })
    .strict(),
]);

export type SmartHomeAction = z.infer<typeof smartHomeActionSchema>;

export const stationPlayerStateSchema = z.object({
  playing: z.boolean(),
  volume: z.number().min(0).max(1).nullable(),
  aliceState: z.string().nullable(),
  title: z.string().nullable(),
  subtitle: z.string().nullable(),
  hasNext: z.boolean(),
  hasPrev: z.boolean(),
});

export type StationPlayerState = z.infer<typeof stationPlayerStateSchema>;

export const smartHomeStationSchema = z.object({
  id: z.string(),
  quasarId: z.string(),
  platform: z.string(),
  name: z.string(),
  roomId: z.string().nullable(),
  roomName: z.string().nullable().default(null),
  householdId: z.string().nullable(),
  householdName: z.string().nullable().default(null),
  online: z.boolean(),
  mode: z.enum(["local", "cloud"]),
  player: stationPlayerStateSchema,
});

export type SmartHomeStation = z.infer<typeof smartHomeStationSchema>;

export const notifyScopeSchema = z.enum(["selected", "all"]);

export type NotifyScope = z.infer<typeof notifyScopeSchema>;

export const notifyReplyModeSchema = z.enum([
  "summary",
  "chunks",
  "llm",
  "status",
]);

export type NotifyReplyMode = z.infer<typeof notifyReplyModeSchema>;

export const notifySettingsSchema = z.object({
  stationId: z.string(),
  onIdle: z.boolean(),
  onFailed: z.boolean(),
  onInteraction: z.boolean(),
  scope: notifyScopeSchema.default("selected"),
  replyMode: notifyReplyModeSchema.default("summary"),
  llmBaseUrl: z.string().default(""),
  llmModel: z.string().default(""),
  llmConfigured: z.boolean().default(false),
});

export type NotifySettings = z.infer<typeof notifySettingsSchema>;

export const threadNotifyStationSchema = z.object({
  id: z.string(),
  name: z.string(),
  roomName: z.string().nullable(),
  online: z.boolean(),
});

export type ThreadNotifyStation = z.infer<typeof threadNotifyStationSchema>;

export const threadNotifyStateSchema = z.object({
  enabled: z.boolean(),
  stationId: z.string().nullable(),
});

export type ThreadNotifyState = z.infer<typeof threadNotifyStateSchema>;

export const dialogSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  allowedUserId: z.string().default(""),
  skillId: z.string().default(""),
  webhookPath: z.string(),
  lastThreadId: z.string().nullable().default(null),
  lastThreadTitle: z.string().nullable().default(null),
  lastSeenUserId: z.string().nullable().default(null),
});

export type DialogSettings = z.infer<typeof dialogSettingsSchema>;
