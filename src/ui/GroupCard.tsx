import { useState } from "react";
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
import { PowerToggle, StarButton } from "./DeviceCard";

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
  const [expanded, setExpanded] = useState(false);
  const baseCapabilities = groupCapabilities(group, devices);
  const { capabilities, run, pending } = useOptimisticCapabilities(
    baseCapabilities,
    execute,
    "Не удалось выполнить команду группы.",
  );
  const onOff = capabilityOf(capabilities, "on_off");
  const isOn = onOff?.on === true;
  const hasControls = capabilities.some((capability) => capability.kind !== "on_off");
  const brightness = capabilityOf(capabilities, "brightness");
  const summaryParts = [`Группа · ${group.deviceIds.length} устр.`];
  if (brightness?.value !== null && brightness?.value !== undefined) {
    summaryParts.push(`${Math.round(brightness.value)}%`);
  }

  return (
    <div
      className={cn(
        "flex min-h-16 flex-col justify-center rounded-lg border border-border bg-card p-2.5 transition-colors",
        isOn && "border-primary/40",
      )}
    >
      <div className="flex items-center gap-2">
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
            {summaryParts.join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <StarButton active={favorite} onClick={onToggleFavorite} />
          {hasControls ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-expanded={expanded}
              aria-label={`Параметры «${group.name}»`}
              onClick={() => setExpanded((previous) => !previous)}
            >
              <Icon
                name={expanded ? "ChevronDown" : "SlidersHorizontal"}
                className="size-3.5"
              />
            </Button>
          ) : null}
          {onOff === undefined ? null : (
            <PowerToggle
              name={group.name}
              on={isOn}
              pending={pending}
              onToggle={() => {
                void run([{ kind: "on_off", on: !isOn }]);
              }}
            />
          )}
        </div>
      </div>

      {expanded && hasControls ? (
        <div className="mt-2.5 flex flex-col gap-2.5 border-t border-border pt-2.5">
          <CapabilityControls capabilities={capabilities} disabled={pending} run={run} />
        </div>
      ) : null}
    </div>
  );
}
