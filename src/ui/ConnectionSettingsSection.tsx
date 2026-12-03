import { useEffect, useState } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { rpcContract } from "../../server";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { OAuthGuide } from "./OAuthSetupCard";

type TestResult =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok"; deviceCount: number; scenarioCount: number }
  | { state: "error"; message: string };

export function ConnectionSettingsSection() {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [result, setResult] = useState<TestResult>({ state: "idle" });
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpc
      .call("getStatus")
      .then((status) => {
        if (!cancelled) setConfigured(status.configured);
      })
      .catch(() => {
        if (!cancelled) setConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, [rpc]);

  const test = async () => {
    setResult({ state: "testing" });
    try {
      const response = await rpc.call("testConnection");
      if (response.ok) {
        setConfigured(true);
        setResult({
          state: "ok",
          deviceCount: response.deviceCount ?? 0,
          scenarioCount: response.scenarioCount ?? 0,
        });
        toast.success("Подключение работает");
      } else {
        setResult({
          state: "error",
          message: response.error ?? "Не удалось проверить подключение.",
        });
      }
    } catch (cause) {
      setResult({
        state: "error",
        message: cause instanceof Error ? cause.message : "Не удалось проверить подключение.",
      });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={result.state === "testing"}
          onClick={() => void test()}
        >
          <Icon
            name={result.state === "testing" ? "Loader2" : "PlugZap"}
            className={cn("size-4", result.state === "testing" && "animate-spin")}
          />
          Проверить подключение
        </Button>
        <ResultBadge result={result} configured={configured} />
        {configured === false ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-xs"
            onClick={() => navigate.experimental_toSettings()}
          >
            Настройки плагина
          </Button>
        ) : null}
      </div>

      <OAuthGuide
        onOpenSettings={() => navigate.experimental_toSettings()}
        showSettingsButton={false}
      />

      <p className="text-xs text-muted-foreground">
        Токен хранится как секрет на сервере BB: он не показывается в интерфейсе и не
        возвращается фронтенду. Новый токен применяется сразу после сохранения — перезагружать
        плагин не нужно.
      </p>
    </div>
  );
}

function ResultBadge({
  result,
  configured,
}: {
  result: TestResult;
  configured: boolean | null;
}) {
  if (result.state === "testing") {
    return (
      <span className="text-xs text-muted-foreground">Проверяем подключение…</span>
    );
  }
  if (result.state === "ok") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs">
        <Icon name="CircleCheck" className="size-3.5 text-primary" />
        Подключено: {result.deviceCount} устройств, {result.scenarioCount} сценариев
      </span>
    );
  }
  if (result.state === "error") {
    return (
      <span role="alert" className="text-xs text-destructive">
        {result.message}
      </span>
    );
  }
  if (configured === false) {
    return (
      <span className="text-xs text-muted-foreground">OAuth-токен не задан</span>
    );
  }
  return null;
}
