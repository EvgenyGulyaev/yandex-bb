import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { experimental_usePluginId } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export interface CollapsibleSectionProps {
  sectionKey: string;
  title: string;
  count?: number;
  activeCount?: number;
  collapsed: boolean;
  onToggle(): void;
  trailing?: ReactNode;
  children: ReactNode;
}

export function CollapsibleSection({
  sectionKey,
  title,
  count,
  activeCount,
  collapsed,
  onToggle,
  trailing,
  children,
}: CollapsibleSectionProps) {
  const highlighted = activeCount !== undefined && activeCount > 0;
  const badge =
    highlighted && count !== undefined
      ? `${activeCount}/${count} вкл`
      : count === undefined
        ? undefined
        : String(count);

  return (
    <section className="flex flex-col gap-2" data-section={sectionKey}>
      <h2>
        <div className="flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-state-hover/70">
          <button
            type="button"
            aria-expanded={!collapsed}
            title={collapsed ? `Развернуть «${title}»` : `Свернуть «${title}»`}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onClick={onToggle}
          >
            <Icon
              name={collapsed ? "ChevronRight" : "ChevronDown"}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {title}
            </span>
            {badge === undefined ? null : (
              <span
                className={cn(
                  "shrink-0 rounded-full border px-1.5 text-[10px] font-normal tabular-nums",
                  highlighted
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border text-muted-foreground",
                )}
                title={
                  highlighted && count !== undefined
                    ? `Включено ${activeCount} из ${count}`
                    : `Всего: ${count}`
                }
              >
                {badge}
              </span>
            )}
          </button>
          {trailing === undefined ? null : <div className="shrink-0">{trailing}</div>}
        </div>
      </h2>
      {collapsed ? null : children}
    </section>
  );
}

function readCollapsed(storageKey: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((value): value is string => typeof value === "string"));
  } catch {
    return new Set();
  }
}

function writeCollapsed(storageKey: string, collapsed: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify([...collapsed]));
  } catch {
    // Storage may be unavailable or full; collapse state is best-effort.
  }
}

export function useCollapsedSections() {
  const pluginId = experimental_usePluginId();
  const storageKey = `${pluginId}:collapsed-sections`;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => readCollapsed(storageKey));

  const persist = useCallback(
    (next: Set<string>) => {
      setCollapsed(next);
      writeCollapsed(storageKey, next);
    },
    [storageKey],
  );

  const isCollapsed = useCallback((key: string) => collapsed.has(key), [collapsed]);

  const toggle = useCallback(
    (key: string) => {
      const next = new Set(collapsed);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      persist(next);
    },
    [collapsed, persist],
  );

  const setCollapsedKeys = useCallback(
    (keys: string[], value: boolean) => {
      const next = new Set(collapsed);
      for (const key of keys) {
        if (value) next.add(key);
        else next.delete(key);
      }
      persist(next);
    },
    [collapsed, persist],
  );

  return { isCollapsed, toggle, setCollapsedKeys };
}
