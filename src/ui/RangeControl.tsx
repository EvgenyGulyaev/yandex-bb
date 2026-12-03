import { useCallback, useEffect, useId, useState } from "react";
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
