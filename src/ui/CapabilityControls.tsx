import { useState } from "react";
import type { SmartHomeAction, SmartHomeCapability } from "../shared/schema";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { RangeControl } from "./RangeControl";
import {
  COLOR_PRESETS,
  capabilityOf,
  formatNumber,
  hexToRgb,
  hsvToRgb,
  rgbToHex,
  rgbToHsv,
  sceneLabel,
  temperatureAtK,
} from "./format";

export interface CapabilityControlsProps {
  capabilities: SmartHomeCapability[];
  disabled?: boolean;
  hideBrightness?: boolean;
  run(actions: SmartHomeAction[]): Promise<boolean>;
}

export function CapabilityControls({
  capabilities,
  disabled = false,
  hideBrightness = false,
  run,
}: CapabilityControlsProps) {
  const brightness = capabilityOf(capabilities, "brightness");
  const showBrightness = brightness !== undefined && !hideBrightness;
  const temperature = capabilityOf(capabilities, "temperature_k");
  const rgb = capabilityOf(capabilities, "color_rgb");
  const hsv = capabilityOf(capabilities, "color_hsv");
  const scenes = capabilityOf(capabilities, "color_scene");
  const ranges = capabilities.filter(
    (capability): capability is Extract<SmartHomeCapability, { kind: "range" }> =>
      capability.kind === "range",
  );
  const modes = capabilities.filter(
    (capability): capability is Extract<SmartHomeCapability, { kind: "mode" }> =>
      capability.kind === "mode",
  );
  const toggles = capabilities.filter(
    (capability): capability is Extract<SmartHomeCapability, { kind: "toggle" }> =>
      capability.kind === "toggle",
  );

  const hasSliders =
    showBrightness || temperature !== undefined || ranges.length > 0;
  const hasColor = rgb !== undefined || hsv !== undefined;
  const hasScenes = scenes !== undefined && scenes.scenes.length > 0;

  if (
    !hasSliders &&
    !hasColor &&
    !hasScenes &&
    modes.length === 0 &&
    toggles.length === 0
  ) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      {showBrightness && brightness !== undefined ? (
        <RangeControl
          key="brightness"
          label="Яркость"
          value={brightness.value}
          min={brightness.min}
          max={brightness.max}
          step={Math.max(1, brightness.precision)}
          format={(value) => `${Math.round(value)}%`}
          disabled={disabled}
          onCommit={(value) => {
            void run([{ kind: "brightness", value }]);
          }}
        />
      ) : null}
      {temperature === undefined ? null : (
        <RangeControl
          key="temperature"
          label="Цветовая температура"
          value={temperature.value}
          min={temperature.min}
          max={temperature.max}
          step={100}
          format={(value) => `${Math.round(value)} K`}
          trackStyle={{
            background: temperatureAtK(
              temperature.value ?? temperature.min,
              temperature.min,
              temperature.max,
            ),
          }}
          disabled={disabled}
          onCommit={(value) => {
            void run([{ kind: "temperature_k", value: Math.round(value) }]);
          }}
        />
      )}
      {ranges.map((range) => (
        <RangeControl
          key={`range-${range.instance}`}
          label={range.instance}
          value={range.value}
          min={range.min}
          max={range.max}
          step={Math.max(1, range.precision)}
          format={(value) => `${formatNumber(value)}${range.unit ?? ""}`}
          disabled={disabled}
          onCommit={(value) => {
            void run([{ kind: "range", instance: range.instance, value }]);
          }}
        />
      ))}
      {hasColor ? (
        <ColorControls
          rgb={rgb}
          hsv={hsv}
          disabled={disabled}
          run={run}
        />
      ) : null}
      {hasScenes ? (
        <div className="flex flex-wrap gap-1.5">
          {scenes.scenes.map((scene) => (
            <Button
              key={scene}
              size="sm"
              variant={scenes.value === scene ? "secondary" : "outline"}
              disabled={disabled}
              onClick={() => {
                void run([{ kind: "color_scene", scene }]);
              }}
            >
              {sceneLabel(scene)}
            </Button>
          ))}
        </div>
      ) : null}
      {modes.map((mode) => (
        <div key={`mode-${mode.instance}`} className="flex flex-wrap gap-1.5">
          {mode.modes.map((value) => (
            <Button
              key={value}
              size="sm"
              variant={mode.value === value ? "secondary" : "outline"}
              disabled={disabled}
              onClick={() => {
                void run([{ kind: "mode", instance: mode.instance, value }]);
              }}
            >
              {value}
            </Button>
          ))}
        </div>
      ))}
      {toggles.map((toggle) => (
        <label
          key={`toggle-${toggle.instance}`}
          className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
        >
          <span>{toggle.instance}</span>
          <input
            type="checkbox"
            checked={toggle.value === true}
            disabled={disabled}
            aria-label={toggle.instance}
            onChange={(event) => {
              void run([
                { kind: "toggle", instance: toggle.instance, value: event.target.checked },
              ]);
            }}
          />
        </label>
      ))}
    </div>
  );
}

function ColorControls({
  rgb,
  hsv,
  disabled,
  run,
}: {
  rgb?: Extract<SmartHomeCapability, { kind: "color_rgb" }>;
  hsv?: Extract<SmartHomeCapability, { kind: "color_hsv" }>;
  disabled: boolean;
  run(actions: SmartHomeAction[]): Promise<boolean>;
}) {
  const currentRgb =
    rgb?.value ?? (hsv?.value === null || hsv?.value === undefined
      ? null
      : hsvToRgb(hsv.value.h, hsv.value.s, hsv.value.v));
  const [customOpen, setCustomOpen] = useState(false);

  const apply = (value: number) => {
    if (rgb !== undefined) {
      void run([{ kind: "color_rgb", value }]);
      return;
    }
    const hsvValue = rgbToHsv(value);
    void run([{ kind: "color_hsv", ...hsvValue }]);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {COLOR_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            title={preset.label}
            aria-label={preset.label}
            disabled={disabled}
            className={cn(
              "size-6 rounded-full border border-border transition-transform hover:scale-110",
              currentRgb === preset.rgb && "ring-2 ring-ring ring-offset-1",
              disabled && "cursor-not-allowed opacity-50",
            )}
            style={{ backgroundColor: rgbToHex(preset.rgb) }}
            onClick={() => apply(preset.rgb)}
          />
        ))}
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="size-6"
          aria-label="Свой цвет"
          aria-pressed={customOpen}
          disabled={disabled}
          onClick={() => setCustomOpen((previous) => !previous)}
        >
          <Icon name="Palette" className="size-3.5" />
        </Button>
      </div>
      {customOpen ? (
        <ColorPicker
          value={currentRgb ?? 0xffffff}
          disabled={disabled}
          onPick={apply}
        />
      ) : null}
    </div>
  );
}

function ColorPicker({
  value,
  disabled,
  onPick,
}: {
  value: number;
  disabled: boolean;
  onPick(value: number): void;
}) {
  const [hex, setHex] = useState(rgbToHex(value));

  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label="Цвет"
        className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent p-0.5"
        value={rgbToHex(value)}
        disabled={disabled}
        onChange={(event) => {
          const next = hexToRgb(event.target.value);
          setHex(event.target.value);
          onPick(next);
        }}
      />
      <Input
        aria-label="HEX"
        className="h-8 max-w-[110px] font-mono text-xs"
        value={hex}
        disabled={disabled}
        onChange={(event) => {
          setHex(event.target.value);
          if (/^#[0-9a-f]{6}$/iu.test(event.target.value)) {
            onPick(hexToRgb(event.target.value));
          }
        }}
        onBlur={() => setHex(rgbToHex(value))}
      />
    </div>
  );
}
