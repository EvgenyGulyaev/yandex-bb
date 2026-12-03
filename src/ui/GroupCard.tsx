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
import { RangeControl } from "./RangeControl";
import { useOptimisticCapabilities } from "./use-optimistic-capabilities";
import {
  capabilityOf,
  categoryIcon,
  deviceTone,
  groupCapabilities,
  type DeviceTone,
} from "./format";
import { PowerToggle, StarButton, statusDotClasses } from "./DeviceCard";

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
  const brightness = capabilityOf(capabilities, "brightness");
  const tone = deviceTone(group.category, isOn);
  const extraControls = capabilities.some(
    (capability) => capability.kind !== "on_off" && capability.kind !== "brightness",
  );
  const capsule = isOn && brightness !== undefined;
  const showParams = extraControls || (brightness !== undefined && !capsule);
  const summary =
    onOff === undefined
      ? `Группа · ${group.deviceIds.length} устр.`
      : `${isOn ? "Вкл" : "Выкл"} · Группа · ${group.deviceIds.length} устр.`;

  return (
    <div
      className={cn(
        "group flex flex-col rounded-2xl border p-3 transition-colors",
        cardToneClasses(tone),
        "hover:border-border",
      )}
    >
      <div className="flex items-center gap-2">
        {onOff === undefined ? (
          <div className={cn(iconBaseClasses, iconToneClasses(tone))}>
            <Icon name={categoryIcon(group.category)} className="size-4" />
          </div>
        ) : (
          <button
            type="button"
            className={cn(
              iconBaseClasses,
              iconToneClasses(tone),
              "cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            )}
            aria-label={`Переключить «${group.name}»`}
            title={isOn ? `Выключить группу «${group.name}»` : `Включить группу «${group.name}»`}
            disabled={pending}
            onClick={() => {
              void run([{ kind: "on_off", on: !isOn }]);
            }}
          >
            <Icon name={categoryIcon(group.category)} className="size-4" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-tight" title={group.name}>
            {group.name}
          </p>
          <p className="flex min-w-0 items-center gap-1 truncate text-[11px] text-muted-foreground" title={summary}>
            {onOff === undefined ? null : (
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  statusDotClasses(tone, isOn),
                )}
              />
            )}
            <span className="truncate">
              {summary}
              {!isOn && brightness?.value !== null && brightness?.value !== undefined
                ? ` · ${Math.round(brightness.value)}%`
                : ""}
            </span>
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
              aria-label={`Параметры «${group.name}»`}
              title={
                expanded
                  ? "Свернуть параметры группы"
                  : "Параметры группы: температура, цвет, режимы"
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
              name={group.name}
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

      {expanded && (extraControls || (brightness !== undefined && !capsule)) ? (
        <div className="mt-2.5 flex flex-col gap-2.5 border-t border-border/70 pt-2.5">
          <CapabilityControls
            capabilities={capabilities}
            disabled={pending}
            hideBrightness={capsule}
            run={run}
          />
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
