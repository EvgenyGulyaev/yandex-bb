import { useCallback, useEffect, useId, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const VALUE_CHANGE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
]);

export interface RangeControlProps {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step?: number;
  format(value: number): string;
  trackStyle?: React.CSSProperties;
  disabled?: boolean;
  variant?: "default" | "capsule";
  onCommit(value: number): void;
}

export function RangeControl({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  trackStyle,
  disabled = false,
  variant = "default",
  onCommit,
}: RangeControlProps) {
  const id = useId();
  const [draft, setDraft] = useState<number>(value ?? min);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) setDraft(value ?? min);
  }, [value, min, dragging]);

  const commit = useCallback(
    (next: number) => {
      const rounded = Math.round(next / step) * step;
      setDragging(false);
      setDraft(rounded);
      onCommit(rounded);
    },
    [onCommit, step],
  );

  const displayValue = dragging ? draft : (value ?? draft);
  const ratio =
    max === min ? 0 : Math.min(100, Math.max(0, ((displayValue - min) / (max - min)) * 100));

  if (variant === "capsule") {
    return (
      <div
        className={cn(
          "relative h-7 overflow-hidden rounded-xl bg-amber-500/10 ring-1 ring-inset ring-amber-500/25",
          disabled && "opacity-60",
        )}
      >
        <div
          aria-hidden
          className="absolute inset-y-0 left-0 bg-amber-500/30"
          style={{ width: `${ratio}%` }}
        />
        <div className="relative flex h-full items-center gap-1.5 px-2 text-[11px] font-medium text-amber-700 dark:text-amber-200">
          <Icon name="Sun" className="size-3.5 shrink-0" />
          <span className="tabular-nums">{format(displayValue)}</span>
          <span className="ml-auto text-[10px] text-amber-700/70 dark:text-amber-200/70">
            Яркость
          </span>
        </div>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={displayValue}
          disabled={disabled}
          aria-label={label}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent opacity-0 disabled:cursor-not-allowed"
          onChange={(event) => {
            setDragging(true);
            setDraft(Number(event.target.value));
          }}
          onPointerUp={() => {
            if (dragging) commit(draft);
          }}
          onKeyUp={(event) => {
            if (!dragging && !VALUE_CHANGE_KEYS.has(event.key)) return;
            commit(Number(event.currentTarget.value));
          }}
          onBlur={() => {
            if (dragging) commit(draft);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <label htmlFor={id} className="text-muted-foreground">
          {label}
        </label>
        <span className="font-mono tabular-nums text-foreground">
          {format(displayValue)}
        </span>
      </div>
      <div
        className="relative h-6 rounded-md"
        style={trackStyle === undefined ? { background: "var(--state-hover, transparent)" } : trackStyle}
      >
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={displayValue}
          disabled={disabled}
          aria-label={label}
          className={cn(
            "h-6 w-full cursor-pointer appearance-none bg-transparent",
            "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-transparent",
            "[&::-webkit-slider-thumb]:mt-[-5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-border [&::-webkit-slider-thumb]:bg-background [&::-webkit-slider-thumb]:shadow-sm",
            "[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-transparent",
            "[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-border [&::-moz-range-thumb]:bg-background",
            disabled && "cursor-not-allowed opacity-50",
          )}
          onChange={(event) => {
            setDragging(true);
            setDraft(Number(event.target.value));
          }}
          onPointerUp={() => {
            if (dragging) commit(draft);
          }}
          onKeyUp={(event) => {
            if (!dragging && !VALUE_CHANGE_KEYS.has(event.key)) return;
            commit(Number(event.currentTarget.value));
          }}
          onBlur={() => {
            if (dragging) commit(draft);
          }}
        />
      </div>
    </div>
  );
}
