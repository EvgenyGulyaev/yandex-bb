import type {
  ConnectionState,
  ProviderFeatures,
  SmartHomeAction,
  SmartHomeCapability,
  SmartHomeSnapshot,
} from "../shared/schema";

export interface ActionExecutionResult {
  ok: boolean;
  error?: string;
}

export interface BatchActionResult {
  ok: boolean;
  error?: string;
  offlineDeviceIds?: string[];
}

export interface ConnectionTestResult {
  ok: boolean;
  deviceCount?: number;
  scenarioCount?: number;
  error?: string;
}

export interface DeviceDetails {
  connectionState: ConnectionState;
  capabilities?: SmartHomeCapability[];
  lastUpdated?: number | null;
}

export interface SmartHomeProvider {
  readonly id: string;
  readonly features: ProviderFeatures;
  getSnapshot(signal?: AbortSignal): Promise<SmartHomeSnapshot>;
  executeDeviceAction(
    deviceId: string,
    actions: SmartHomeAction[],
    signal?: AbortSignal,
  ): Promise<ActionExecutionResult>;
  executeGroupAction(
    groupId: string,
    actions: SmartHomeAction[],
    signal?: AbortSignal,
  ): Promise<ActionExecutionResult>;
  executeBatchDeviceAction(
    deviceIds: string[],
    actions: SmartHomeAction[],
    signal?: AbortSignal,
  ): Promise<BatchActionResult>;
  runScenario(scenarioId: string, signal?: AbortSignal): Promise<ActionExecutionResult>;
  testConnection(signal?: AbortSignal): Promise<ConnectionTestResult>;
  getDeviceState?(deviceId: string, signal?: AbortSignal): Promise<ConnectionState>;
  getDeviceDetails?(
    deviceId: string,
    signal?: AbortSignal,
  ): Promise<DeviceDetails>;
}
