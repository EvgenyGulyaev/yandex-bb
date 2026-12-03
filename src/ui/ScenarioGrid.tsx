import { useState } from "react";
import { toast } from "sonner";
import type { SmartHomeScenario } from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { StarButton } from "./DeviceCard";

const SCENARIO_ICONS: Record<string, string> = {
  sun: "Sun",
  sunrise: "Sunrise",
  sunset: "Sunset",
  home: "Home",
  moon: "Moon",
  night: "Moon",
  alarm: "Bell",
  bell: "Bell",
  light: "Lightbulb",
  lamp: "Lightbulb",
  power: "Power",
  party: "PartyPopper",
  movie: "Clapperboard",
  music: "Music",
  snowflake: "Snowflake",
  flame: "Flame",
};

export function scenarioIcon(scenario: SmartHomeScenario): string {
  if (scenario.isActive) return "Play";
  const key = scenario.icon?.trim().toLowerCase();
  if (key === undefined || key === "") return "Sparkles";
  return SCENARIO_ICONS[key] ?? "Sparkles";
}

export function ScenarioGrid({
  scenarios,
  favorites,
  onToggleFavorite,
  execute,
}: {
  scenarios: SmartHomeScenario[];
  favorites: string[];
  onToggleFavorite(id: string): void;
  execute(id: string): Promise<{ ok: boolean; error?: string }>;
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const ordered = [...scenarios].sort(
    (left, right) => Number(right.isActive) - Number(left.isActive),
  );

  const runScenario = async (scenario: SmartHomeScenario) => {
    if (pendingId !== null) return;
    setPendingId(scenario.id);
    try {
      const result = await execute(scenario.id);
      if (result.ok) toast.success(`Сценарий «${scenario.name}» запущен`);
      else toast.error(result.error ?? "Не удалось запустить сценарий.");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Не удалось запустить сценарий.");
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {ordered.map((scenario) => {
        const isFavorite = favorites.includes(scenario.id);
        return (
          <div
            key={scenario.id}
            className={cn(
              "group flex items-center gap-1 rounded-xl border border-border/70 bg-card px-1.5 py-1 transition-colors hover:border-border",
              scenario.isActive
                ? "border-primary/35 bg-primary/[0.06]"
                : "opacity-80",
            )}
          >
            <Button
              variant="ghost"
              size="sm"
              className="h-9 min-w-0 flex-1 justify-start gap-2 rounded-lg px-1.5"
              title={`Запустить сценарий «${scenario.name}»`}
              disabled={pendingId !== null}
              onClick={() => {
                void runScenario(scenario);
              }}
            >
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full",
                  scenario.isActive
                    ? "bg-primary/15 text-primary"
                    : "bg-muted/80 text-muted-foreground",
                )}
              >
                {pendingId === scenario.id ? (
                  <Icon name="Loader2" className="size-3.5 animate-spin" />
                ) : (
                  <Icon name={scenarioIcon(scenario)} className="size-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-left text-xs">
                {scenario.name}
              </span>
            </Button>
            <StarButton
              active={isFavorite}
              onClick={() => onToggleFavorite(scenario.id)}
              className={cn(
                isFavorite
                  ? "opacity-100"
                  : "opacity-40 group-hover:opacity-100 focus-visible:opacity-100",
              )}
            />
          </div>
        );
      })}
    </div>
  );
}
