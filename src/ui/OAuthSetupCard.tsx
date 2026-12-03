import { useState } from "react";
import { experimental_copyToClipboard, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";

const STEP_CLIENT = "https://oauth.yandex.ru/client/new";

export function buildAuthorizeUrl(clientId: string): string | null {
  const trimmed = clientId.trim();
  if (trimmed === "") return null;
  return `https://oauth.yandex.ru/authorize?response_type=token&client_id=${encodeURIComponent(trimmed)}`;
}

export interface OAuthGuideProps {
  onOpenSettings(): void;
  showSettingsButton?: boolean;
}

export function OAuthGuide({ onOpenSettings, showSettingsButton = true }: OAuthGuideProps) {
  const navigate = useBbNavigate();
  const [clientId, setClientId] = useState("");
  const authorizeUrl = buildAuthorizeUrl(clientId);

  const copyLink = async () => {
    if (authorizeUrl === null) return;
    const copied = await experimental_copyToClipboard({ text: authorizeUrl });
    if (copied) toast.success("Ссылка скопирована");
    else toast.error("Не удалось скопировать ссылку");
  };

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
          <Icon name="alice-smart-home/yandex" className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Подключите Умный дом с Алисой</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Плагин работает через официальный API Яндекса. Нужен OAuth-токен с правами{" "}
            <code className="font-mono">iot:view</code> и{" "}
            <code className="font-mono">iot:control</code>.
          </p>
        </div>
      </div>

      <ol className="flex flex-col gap-2 text-xs text-muted-foreground">
        <li className="flex gap-2">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-[10px] font-semibold text-foreground">
            1
          </span>
          <span>
            Создайте приложение на{" "}
            <button
              type="button"
              className="text-primary underline underline-offset-2"
              onClick={() => navigate.openUrl(STEP_CLIENT)}
            >
              oauth.yandex.ru/client/new
            </button>
            . Включите доступы <code className="font-mono">iot:view</code> и{" "}
            <code className="font-mono">iot:control</code>.
          </span>
        </li>
        <li className="flex gap-2">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-[10px] font-semibold text-foreground">
            2
          </span>
          <span>
            Callback URI укажите{" "}
            <code className="font-mono">https://oauth.yandex.ru/verification_code</code>.
          </span>
        </li>
        <li className="flex gap-2">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-[10px] font-semibold text-foreground">
            3
          </span>
          <span>
            Получите токен по ссылке ниже и вставьте <code className="font-mono">access_token</code>{" "}
            в настройку «OAuth-токен Яндекса».
          </span>
        </li>
      </ol>

      <div className="flex flex-col gap-2">
        <label htmlFor="oauth-client-id" className="text-xs font-medium">
          Client ID вашего приложения
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="oauth-client-id"
            value={clientId}
            placeholder="Например, 1a2b3c4d5e6f7g8h9i0j"
            className="min-w-40 flex-1 font-mono text-xs"
            onChange={(event) => setClientId(event.target.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={authorizeUrl === null}
            onClick={() => {
              if (authorizeUrl !== null) navigate.openUrl(authorizeUrl);
            }}
          >
            <Icon name="ExternalLink" className="size-4" />
            Открыть
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={authorizeUrl === null}
            onClick={() => {
              void copyLink();
            }}
          >
            <Icon name="Copy" className="size-4" />
            Копировать
          </Button>
        </div>
        {authorizeUrl === null ? (
          <p className="text-[11px] text-muted-foreground">
            Ссылка на авторизацию появится после ввода Client ID.
          </p>
        ) : (
          <code className="break-all rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] text-muted-foreground">
            {authorizeUrl}
          </code>
        )}
      </div>

      {showSettingsButton ? (
        <Button type="button" size="sm" className="self-start" onClick={onOpenSettings}>
          <Icon name="Settings" className="size-4" />
          Открыть настройки
        </Button>
      ) : null}
    </div>
  );
}
