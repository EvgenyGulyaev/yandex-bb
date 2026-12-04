import { useCallback, useEffect, useState } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { rpcContract } from "../../server";
import type { NotifySettings, SmartHomeStation } from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { OAuthGuide } from "./OAuthSetupCard";

type TestResult =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok"; deviceCount: number; scenarioCount: number }
  | { state: "error"; message: string };

type QuasarResult =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok"; speakerCount: number; localCount: number }
  | { state: "error"; message: string };

const EMPTY_NOTIFY: NotifySettings = {
  stationId: "",
  onIdle: false,
  onFailed: false,
  onInteraction: false,
  scope: "selected",
  replyMode: "summary",
};

export function ConnectionSettingsSection() {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [result, setResult] = useState<TestResult>({ state: "idle" });
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [quasar, setQuasar] = useState<QuasarResult>({ state: "idle" });
  const [quasarConfigured, setQuasarConfigured] = useState(false);
  const [stations, setStations] = useState<SmartHomeStation[]>([]);
  const [notify, setNotify] = useState<NotifySettings>(EMPTY_NOTIFY);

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

  const loadStations = useCallback(async () => {
    try {
      const response = await rpc.call("getStations");
      setQuasarConfigured(response.quasarConfigured);
      setStations(response.stations);
      setNotify(response.notify);
    } catch {
      // Quasar опционален — секция остаётся скрытой.
    }
  }, [rpc]);

  useEffect(() => {
    void loadStations();
  }, [loadStations]);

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

  const testQuasar = async () => {
    setQuasar({ state: "testing" });
    try {
      const response = await rpc.call("quasarTestConnection");
      if (response.ok) {
        setQuasar({
          state: "ok",
          speakerCount: response.speakerCount ?? 0,
          localCount: response.localCount ?? 0,
        });
        toast.success("Quasar подключён");
        void loadStations();
      } else {
        setQuasar({
          state: "error",
          message: response.error ?? "Не удалось проверить Quasar.",
        });
      }
    } catch (cause) {
      setQuasar({
        state: "error",
        message: cause instanceof Error ? cause.message : "Не удалось проверить Quasar.",
      });
    }
  };

  const saveNotify = async (patch: Partial<NotifySettings>): Promise<void> => {
    setNotify((previous) => ({ ...previous, ...patch }));
    try {
      const response = await rpc.call("setNotifySettings", patch);
      setNotify(response.notify);
    } catch (cause) {
      toast.error(
        cause instanceof Error
          ? cause.message
          : "Не удалось сохранить настройки уведомлений.",
      );
    }
  };

  const testSay = async (): Promise<void> => {
    if (notify.stationId === "") return;
    try {
      const response = await rpc.call("stationSay", {
        deviceId: notify.stationId,
        text: "Проверка голосовых уведомлений BB",
      });
      if (response.ok) {
        toast.success("Озвучка отправлена на Станцию");
      } else {
        toast.error(response.error ?? "Не удалось озвучить на Станции.");
      }
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Не удалось озвучить на Станции.",
      );
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 rounded-2xl border border-border/70 bg-card/40 p-3">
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

      <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/40 p-3">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">
            Quasar, Станции и голосовые уведомления (опционально)
          </p>
          <p className="text-xs text-muted-foreground">
            Позволяет управлять Станциями, озвучивать текст и отправлять команды Алисе.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={quasar.state === "testing"}
            onClick={() => void testQuasar()}
          >
            <Icon
              name={quasar.state === "testing" ? "Loader2" : "Radio"}
              className={cn("size-4", quasar.state === "testing" && "animate-spin")}
            />
            Проверить Quasar
          </Button>
          <QuasarBadge result={quasar} />
        </div>

        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
          <li>
            Откройте{" "}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => navigate.openUrl("https://yandex.ru/iot")}
            >
              yandex.ru/iot
            </button>{" "}
            в браузере под своим аккаунтом.
          </li>
          <li>
            Скопируйте cookies (через расширение <em>Copy Cookies</em> в JSON или
            заголовок <code>Cookie</code> из DevTools → Network).
          </li>
          <li>
            Вставьте в поле <strong>«Cookie Яндекса (Quasar, опционально)»</strong> в
            настройках выше.
          </li>
        </ol>

        {quasarConfigured && stations.length > 0 ? (
          <div className="flex flex-col gap-3 border-t border-border/70 pt-3">
            <p className="text-sm font-medium">Голосовые уведомления BB</p>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Станция для уведомлений
              <select
                aria-label="Станция для уведомлений"
                className="h-8 rounded-md border border-input bg-transparent px-2 text-xs text-foreground"
                value={notify.stationId}
                onChange={(event) => {
                  void saveNotify({ stationId: event.target.value });
                }}
              >
                <option value="">Не выбрана</option>
                {stations.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                    {station.roomName ? ` — ${station.roomName}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-3">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Какие треды озвучивать
                <select
                  aria-label="Какие треды озвучивать"
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs text-foreground"
                  value={notify.scope}
                  onChange={(event) => {
                    void saveNotify({
                      scope: event.target.value === "all" ? "all" : "selected",
                    });
                  }}
                >
                  <option value="selected">Только выбранные треды</option>
                  <option value="all">Все треды</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Что озвучивать в ответе
                <select
                  aria-label="Что озвучивать в ответе"
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs text-foreground"
                  value={notify.replyMode}
                  onChange={(event) => {
                    void saveNotify({
                      replyMode:
                        event.target.value === "status" ? "status" : "summary",
                    });
                  }}
                >
                  <option value="summary">Краткий ответ ассистента</option>
                  <option value="status">Только статус треда</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  aria-label="Завершение треда"
                  checked={notify.onIdle}
                  onChange={(event) => {
                    void saveNotify({ onIdle: event.target.checked });
                  }}
                />
                Завершение треда
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  aria-label="Ошибка треда"
                  checked={notify.onFailed}
                  onChange={(event) => {
                    void saveNotify({ onFailed: event.target.checked });
                  }}
                />
                Ошибка треда
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  aria-label="Ожидание ответа"
                  checked={notify.onInteraction}
                  onChange={(event) => {
                    void saveNotify({ onInteraction: event.target.checked });
                  }}
                />
                Ожидание ответа
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              Включить озвучку для отдельного треда можно кнопкой «Алиса» в шапке
              треда или у поля ввода, а выбрать Станцию — в меню треда.
            </p>
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={notify.stationId === ""}
                onClick={() => void testSay()}
              >
                <Icon name="Volume2" className="size-4" />
                Тест озвучки
              </Button>
            </div>
          </div>
        ) : null}
      </div>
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

function QuasarBadge({ result }: { result: QuasarResult }) {
  if (result.state === "testing") {
    return <span className="text-xs text-muted-foreground">Проверяем Quasar…</span>;
  }
  if (result.state === "ok") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs">
        <Icon name="CircleCheck" className="size-3.5 text-primary" />
        Подключено: {result.speakerCount} Станций ({result.localCount} локально по
        Wi-Fi)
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
  return null;
}
