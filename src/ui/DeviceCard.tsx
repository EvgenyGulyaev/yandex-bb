import type { ReactNode } from "react";
import type {
  SmartHomeAction,
  SmartHomeCapability,
  SmartHomeDevice,
  SmartHomeProperty,
} from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { CapabilityControls } from "./CapabilityControls";
import { useOptimisticCapabilities } from "./use-optimistic-capabilities";
import {
  capabilityOf,
  categoryIcon,
  formatNumber,
  propertyLabel,
  propertyUnit,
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
  const { capabilities, run, pending } = useOptimisticCapabilities(
    device.capabilities,
    execute,
    "Не удалось выполнить команду.",
  );
  const onOff = capabilityOf(capabilities, "on_off");
  const hasControls = capabilities.some((capability) => capability.kind !== "on_off");
  const isOn = onOff?.on === true;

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
          <Icon name={categoryIcon(device.category)} className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={device.name}>
            {device.name}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {isOn ? "Включено" : onOff === undefined ? "Без переключателя" : "Выключено"}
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
          {isOn ? "Выключить" : "Включить"}
        </Button>
      )}

      <PropertyPills properties={device.properties} />

      {hasControls ? (
        <CapabilityControls capabilities={capabilities} disabled={pending} run={run} />
      ) : null}
    </div>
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

function formatPropertyValue(property: SmartHomeProperty): string {
  const unit = propertyUnit(property.instance, property.unit);
  const suffix = unit === null ? "" : ` ${unit}`;
  if (typeof property.value === "number") {
    return `${formatNumber(property.value)}${suffix}`;
  }
  return `${property.value ?? "—"}${suffix}`;
}

export interface CardSectionProps {
  title: string;
  count?: number;
  children: ReactNode;
}

export function CardSection({ title, count, children }: CardSectionProps) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
        {count === undefined ? null : (
          <span className="rounded-full border border-border px-1.5 text-[10px] font-normal">
            {count}
          </span>
        )}
      </h2>
      {children}
    </section>
  );
}
