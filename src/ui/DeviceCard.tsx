import { useState } from "react";
import type {
  SmartHomeAction,
  SmartHomeDevice,
  SmartHomeProperty,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { CapabilityControls } from "./CapabilityControls";
import { useOptimisticCapabilities } from "./use-optimistic-capabilities";
import {
  capabilityColor,
  capabilityOf,
  categoryIcon,
  formatDeviceSummary,
  formatPropertyValue,
  propertyLabel,
  rgbToHex,
} from "./format";

export function DeviceCard({
  device,
  favorite,
  onToggleFavorite,
  execute,
}: {
  device: SmartHomeDevice;
  favorite: boolean;
  onToggleFavorite(): void;
  execute(actions: SmartHomeAction[]): Promise<{ ok: boolean; error?: string }>;
}) {
  const [expanded, setExpanded] = useState(false);
  const { capabilities, run, pending } = useOptimisticCapabilities(
    device.capabilities,
    execute,
    "Не удалось выполнить команду.",
  );
  const onOff = capabilityOf(capabilities, "on_off");
  const isOn = onOff?.on === true;
  const hasControls = capabilities.some((capability) => capability.kind !== "on_off");
  const visibleProperties = device.properties.filter((property) => property.value !== null);
  const expandable = hasControls || visibleProperties.length > 1;
  const color = capabilityColor(capabilities);
  const summary = formatDeviceSummary({ capabilities, properties: device.properties });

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
          <Icon name={categoryIcon(device.category)} className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={device.name}>
            {device.name}
          </p>
          <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {color === null ? null : (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full border border-border"
                style={{ backgroundColor: rgbToHex(color) }}
              />
            )}
            <span className="truncate">{summary}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <StarButton active={favorite} onClick={onToggleFavorite} />
          {expandable ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-expanded={expanded}
              aria-label={`Параметры «${device.name}»`}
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
              name={device.name}
              on={isOn}
              pending={pending}
              onToggle={() => {
                void run([{ kind: "on_off", on: !isOn }]);
              }}
            />
          )}
        </div>
      </div>

      {expanded ? (
        <div className="mt-2.5 flex flex-col gap-2.5 border-t border-border pt-2.5">
          <PropertyPills properties={device.properties} />
          {hasControls ? (
            <CapabilityControls capabilities={capabilities} disabled={pending} run={run} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function PowerToggle({
  name,
  on,
  pending,
  onToggle,
}: {
  name: string;
  on: boolean;
  pending: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={on ? `Выключить «${name}»` : `Включить «${name}»`}
      disabled={pending}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
        on ? "bg-primary" : "bg-muted",
      )}
      onClick={onToggle}
    >
      <span
        className={cn(
          "pointer-events-none block size-4 rounded-full bg-background shadow-sm transition-transform",
          on ? "translate-x-4" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function StarButton({
  active,
  onClick,
}: {
  active: boolean;
  onClick(): void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn(
        "size-7 shrink-0 text-muted-foreground hover:text-foreground",
        active && "text-primary hover:text-primary",
      )}
      aria-pressed={active}
      aria-label={active ? "Убрать из избранного" : "Добавить в избранное"}
      onClick={onClick}
    >
      <Icon name="Star" className={cn("size-3.5", active && "fill-current")} />
    </Button>
  );
}

export function PropertyPills({ properties }: { properties: SmartHomeProperty[] }) {
  const visible = properties.filter((property) => property.value !== null);
  if (visible.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {visible.slice(0, 8).map((property) => (
        <span
          key={`${property.kind}-${property.instance}`}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground"
        >
          <span>{propertyLabel(property.instance)}</span>
          <span className="font-mono tabular-nums text-foreground">
            {formatPropertyValue(property)}
          </span>
        </span>
      ))}
    </div>
  );
}
