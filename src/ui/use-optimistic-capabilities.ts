import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type {
  SmartHomeAction,
  SmartHomeCapability,
} from "../shared/schema";
import { applyActions } from "./optimistic";

export type ActionExecutor = (
  actions: SmartHomeAction[],
) => Promise<{ ok: boolean; error?: string }>;

export function useOptimisticCapabilities(
  capabilities: SmartHomeCapability[],
  execute: ActionExecutor,
  fallbackError: string,
): {
  capabilities: SmartHomeCapability[];
  run(actions: SmartHomeAction[]): Promise<boolean>;
  pending: boolean;
} {
  const [predicted, setPredicted] = useState<SmartHomeCapability[] | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setPredicted(null);
  }, [capabilities]);

  const run = useCallback(
    async (actions: SmartHomeAction[]) => {
      const base = predicted ?? capabilities;
      setPredicted(applyActions(base, actions));
      setPending(true);
      try {
        const result = await execute(actions);
        if (!result.ok) {
          setPredicted(null);
          toast.error(result.error ?? fallbackError);
          return false;
        }
        return true;
      } catch (cause) {
        setPredicted(null);
        toast.error(cause instanceof Error ? cause.message : fallbackError);
        return false;
      } finally {
        setPending(false);
      }
    },
    [predicted, capabilities, execute, fallbackError],
  );

  return { capabilities: predicted ?? capabilities, run, pending };
}
