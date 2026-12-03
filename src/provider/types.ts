import type {
  ProviderFeatures,
  SmartHomeAction,
  SmartHomeSnapshot,
} from "../shared/schema";

export interface ActionExecutionResult {
  ok: boolean;
  error?: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  deviceCount?: number;
  scenarioCount?: number;
  error?: string;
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
  runScenario(scenarioId: string, signal?: AbortSignal): Promise<ActionExecutionResult>;
  testConnection(signal?: AbortSignal): Promise<ConnectionTestResult>;
}
