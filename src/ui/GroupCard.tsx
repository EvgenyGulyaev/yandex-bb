import type {
  SmartHomeAction,
  SmartHomeDevice,
  SmartHomeGroup,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { CapabilityControls } from "./CapabilityControls";
import { useOptimisticCapabilities } from "./use-optimistic-capabilities";
import { capabilityOf, categoryIcon, groupCapabilities } from "./format";
import { StarButton } from "./DeviceCard";

export function GroupCard({
  group,
  devices,
  favorite,
  onToggleFavorite,
  execute,
}: {
  group: SmartHomeGroup;
  devices: SmartHomeDevice[];
  favorite: boolean;
  onToggleFavorite(): void;
  execute(actions: SmartHomeAction[]): Promise<{ ok: boolean; error?: string }>;
}) {
  const baseCapabilities = groupCapabilities(group, devices);
  const { capabilities, run, pending } = useOptimisticCapabilities(
    baseCapabilities,
    execute,
    "Не удалось выполнить команду группы.",
  );
  const onOff = capabilityOf(capabilities, "on_off");
  const isOn = onOff?.on === true;
  const hasControls = capabilities.some((capability) => capability.kind !== "on_off");

  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-border bg-card p-3 transition-colors",
        isOn && "border-primary/40",
      )}
    >
      <div className="flex items-start gap-2">
        <div
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-md border border-border",
            isOn ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
          )}
        >
          <Icon name={categoryIcon(group.category)} className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={group.name}>
            {group.name}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            Группа · {group.deviceIds.length} устр.
          </p>
        </div>
        <StarButton active={favorite} onClick={onToggleFavorite} />
      </div>

      {onOff === undefined ? null : (
        <Button
          variant={isOn ? "default" : "outline"}
          size="sm"
          className="w-full"
          aria-pressed={isOn}
          disabled={pending}
          onClick={() => {
            void run([{ kind: "on_off", on: !isOn }]);
          }}
        >
          <Icon name="Power" className="size-4" />
          {isOn ? "Выключить группу" : "Включить группу"}
        </Button>
      )}

      {hasControls ? (
        <CapabilityControls capabilities={capabilities} disabled={pending} run={run} />
      ) : null}
    </div>
  );
}
