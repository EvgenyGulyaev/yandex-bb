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
import { RangeControl } from "./RangeControl";
import { useOptimisticCapabilities } from "./use-optimistic-capabilities";
import {
  capabilityColor,
  capabilityOf,
  categoryIcon,
  deviceTone,
  formatDeviceSummary,
  formatPropertyValue,
  isOfflineDevice,
  propertyLabel,
  rgbToHex,
  type DeviceTone,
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
  const offline = isOfflineDevice(device);
  const isOn = !offline && onOff?.on === true;
  const brightness = capabilityOf(capabilities, "brightness");
  const tone = deviceTone(device.category, isOn);
  const visibleProperties = device.properties.filter((property) => property.value !== null);
  const extraControls = capabilities.some(
    (capability) => capability.kind !== "on_off" && capability.kind !== "brightness",
  );
  const capsule = isOn && brightness !== undefined;
  const showParams =
    extraControls ||
    visibleProperties.length > 0 ||
    (brightness !== undefined && !capsule);
  const color = capabilityColor(capabilities);
  const summary = formatDeviceSummary({ capabilities, properties: device.properties });

  return (
    <div
      className={cn(
        "group flex flex-col rounded-2xl border p-3 transition-colors",
        offline
          ? "border-dashed border-border/70 bg-card opacity-55"
          : cardToneClasses(tone),
        !offline && "hover:border-border",
      )}
    >
      <div className="flex items-center gap-2">
        {onOff === undefined ? (
          <div className={cn(iconBaseClasses, iconToneClasses(tone))}>
            <Icon name={categoryIcon(device.category)} className="size-4" />
          </div>
        ) : (
          <button
            type="button"
            className={cn(
              iconBaseClasses,
              iconToneClasses(tone),
              "cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            )}
            aria-label={`Переключить «${device.name}»`}
            title={isOn ? `Выключить «${device.name}»` : `Включить «${device.name}»`}
            disabled={pending}
            onClick={() => {
              void run([{ kind: "on_off", on: !isOn }]);
            }}
          >
            <Icon name={categoryIcon(device.category)} className="size-4" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-tight" title={device.name}>
            {device.name}
          </p>
          <p
            className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"
            title={offline ? "Устройство не отвечает или обесточено" : summary}
          >
            {offline ? (
              <>
                <Icon name="WifiOff" className="size-3 shrink-0" />
                <span className="truncate">Не в сети</span>
              </>
            ) : (
              <>
                {onOff === undefined ? null : (
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      statusDotClasses(tone, isOn),
                    )}
                  />
                )}
                {color === null ? null : (
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full border border-border"
                    title="Текущий цвет"
                    style={{ backgroundColor: rgbToHex(color) }}
                  />
                )}
                <span className="truncate">{summary}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <StarButton
            active={favorite}
            onClick={onToggleFavorite}
            className={cn(
              favorite
                ? "opacity-100"
                : "opacity-40 group-hover:opacity-100 focus-visible:opacity-100",
            )}
          />
          {showParams ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              aria-expanded={expanded}
              aria-label={`Параметры «${device.name}»`}
              title={
                expanded
                  ? "Свернуть параметры"
                  : "Дополнительные параметры: температура, цвет, режимы"
              }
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
              tone={tone}
              onToggle={() => {
                void run([{ kind: "on_off", on: !isOn }]);
              }}
            />
          )}
        </div>
      </div>

      {capsule && brightness !== undefined ? (
        <div className="mt-2">
          <RangeControl
            label="Яркость"
            value={brightness.value}
            min={brightness.min}
            max={brightness.max}
            step={Math.max(1, brightness.precision)}
            format={(value) => `${Math.round(value)}%`}
            variant="capsule"
            disabled={pending}
            onCommit={(value) => {
              void run([{ kind: "brightness", value }]);
            }}
          />
        </div>
      ) : null}

      {expanded ? (
        <div className="mt-2.5 flex flex-col gap-2.5 border-t border-border/70 pt-2.5">
          <PropertyPills properties={device.properties} />
          {extraControls || (brightness !== undefined && !capsule) ? (
            <CapabilityControls
              capabilities={capabilities}
              disabled={pending}
              hideBrightness={capsule}
              run={run}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const iconBaseClasses =
  "flex size-9 shrink-0 items-center justify-center rounded-full";

function cardToneClasses(tone: DeviceTone): string {
  switch (tone) {
    case "amber":
      return "border-amber-500/35 bg-amber-500/[0.07] dark:border-amber-400/30 dark:bg-amber-400/[0.08]";
    case "emerald":
      return "border-emerald-500/35 bg-emerald-500/[0.06] dark:border-emerald-400/30 dark:bg-emerald-400/[0.08]";
    case "primary":
      return "border-primary/35 bg-primary/[0.06]";
    default:
      return "border-border/70 bg-card";
  }
}

function iconToneClasses(tone: DeviceTone): string {
  switch (tone) {
    case "amber":
      return "bg-amber-500/20 text-amber-600 dark:bg-amber-400/20 dark:text-amber-300";
    case "emerald":
      return "bg-emerald-500/15 text-emerald-600 dark:bg-emerald-400/20 dark:text-emerald-300";
    case "primary":
      return "bg-primary/15 text-primary";
    default:
      return "bg-muted/80 text-muted-foreground";
  }
}

export function statusDotClasses(tone: DeviceTone, isOn: boolean): string {
  if (!isOn) return "bg-muted-foreground/40";
  switch (tone) {
    case "amber":
      return "bg-amber-500 shadow-[0_0_6px_2px_rgba(245,158,11,0.55)]";
    case "emerald":
      return "bg-emerald-500 shadow-[0_0_6px_2px_rgba(16,185,129,0.55)]";
    case "primary":
      return "bg-primary shadow-[0_0_6px_2px_rgba(59,130,246,0.55)]";
    default:
      return "bg-primary shadow-[0_0_6px_2px_rgba(59,130,246,0.55)]";
  }
}

export function PowerToggle({
  name,
  label,
  on,
  pending,
  tone = "primary",
  onToggle,
}: {
  name?: string;
  label?: string;
  on: boolean;
  pending: boolean;
  tone?: DeviceTone;
  onToggle(): void;
}) {
  const accessibleLabel =
    label ??
    (name === undefined
      ? on
        ? "Выключить"
        : "Включить"
      : on
        ? `Выключить «${name}»`
        : `Включить «${name}»`);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      disabled={pending}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
        on ? toggleToneClass(tone) : "bg-muted",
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

function toggleToneClass(tone: DeviceTone): string {
  switch (tone) {
    case "amber":
      return "bg-amber-500";
    case "emerald":
      return "bg-emerald-500";
    case "primary":
      return "bg-primary";
    default:
      return "bg-muted-foreground";
  }
}

export function StarButton({
  active,
  className,
  onClick,
}: {
  active: boolean;
  className?: string;
  onClick(): void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn(
        "size-7 shrink-0 text-muted-foreground hover:text-foreground",
        active && "text-primary hover:text-primary",
        className,
      )}
      aria-pressed={active}
      aria-label={active ? "Убрать из избранного" : "Добавить в избранное"}
      title={active ? "Убрать из избранного" : "Добавить в избранное"}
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
