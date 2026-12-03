import { useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { experimental_VoiceInputTextarea as VoiceInputTextarea } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { SmartHomeStation } from "../shared/schema";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { RangeControl } from "./RangeControl";

type StationPlayerAction = "play" | "pause" | "next" | "prev" | "volume";

type CommandResult = { ok: boolean; error?: string };

export interface StationCardProps {
  station: SmartHomeStation;
  roomLabel?: string | null;
  onPlayer(
    action: StationPlayerAction,
    volume?: number,
  ): Promise<CommandResult>;
  onSay(text: string): Promise<CommandResult>;
  onCommand(text: string): Promise<CommandResult>;
}

export function StationCard({
  station,
  roomLabel,
  onPlayer,
  onSay,
  onCommand,
}: StationCardProps) {
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const [mode, setMode] = useState<"say" | "cmd">("say");
  const [text, setText] = useState("");

  const playing = station.player.playing;
  const volume = station.player.volume;
  const showVolume = volume !== null || station.mode === "local";
  const status = statusLine(station);
  const local = station.mode === "local";
  const resolvedRoom = roomLabel ?? station.roomName ?? null;

  const runPlayer = async (
    action: StationPlayerAction,
    value?: number,
  ): Promise<void> => {
    if (pending) return;
    setPending(true);
    try {
      const result = await onPlayer(action, value);
      if (!result.ok) {
        toast.error(result.error ?? "Не удалось управлять Станцией.");
      }
    } catch (cause) {
      toast.error(
        cause instanceof Error
          ? cause.message
          : "Не удалось управлять Станцией.",
      );
    } finally {
      setPending(false);
    }
  };

  const send = async (): Promise<void> => {
    const value = text.trim();
    if (value === "" || sending || voiceActive) return;
    setSending(true);
    try {
      const result =
        mode === "say" ? await onSay(value) : await onCommand(value);
      if (result.ok) {
        setText("");
        toast.success(
          mode === "say" ? "Текст отправлен на Станцию." : "Команда отправлена Алисе.",
        );
      } else {
        toast.error(result.error ?? "Не удалось отправить на Станцию.");
      }
    } catch (cause) {
      toast.error(
        cause instanceof Error
          ? cause.message
          : "Не удалось отправить на Станцию.",
      );
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void send();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    event.preventDefault();
    if (voiceActive || sending || text.trim() === "") return;
    void send();
  };

  return (
    <div
      className={cn(
        "flex flex-col rounded-2xl border p-3 transition-colors",
        playing
          ? "border-violet-500/35 bg-violet-500/[0.07] dark:border-violet-400/30 dark:bg-violet-400/[0.08]"
          : "border-border/70 bg-card",
      )}
    >
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full",
            playing
              ? "bg-violet-500/20 text-violet-600 dark:text-violet-300"
              : "bg-muted/80 text-muted-foreground",
          )}
        >
          <Icon name="Speaker" className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <p
              className="truncate text-[13px] font-medium leading-tight"
              title={station.name}
            >
              {station.name}
            </p>
            {resolvedRoom === null ? null : (
              <span
                className="inline-flex shrink-0 items-center rounded-md border border-border/80 bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                title={`Комната: ${resolvedRoom}`}
              >
                {resolvedRoom}
              </span>
            )}
          </div>
          <p
            className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"
            title={status}
          >
            <span className="truncate">{status}</span>
            {!station.online && !local ? (
              <span
                className="inline-flex shrink-0 items-center rounded-full border border-amber-500/40 bg-amber-500/[0.08] px-1.5 text-[10px] text-amber-700 dark:text-amber-200"
                title="Станция не в сети — команды и озвучка могут не дойти"
              >
                Оффлайн
              </span>
            ) : null}
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 text-[10px]",
                local
                  ? "border-emerald-500/35 bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-200"
                  : "border-border text-muted-foreground",
              )}
              title={
                local
                  ? "Локальное подключение по Wi-Fi (Glagol): мгновенный плеер, громкость и текущий трек"
                  : "Облачное подключение (Quasar): команды и озвучка через сервер Яндекса"
              }
            >
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  local ? "bg-emerald-500" : "bg-muted-foreground/50",
                )}
              />
              {local ? "Wi-Fi" : "Облако"}
            </span>
          </p>
        </div>
        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border/60 bg-muted/40 p-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-full text-muted-foreground hover:bg-background hover:text-foreground"
            aria-label="Предыдущий трек"
            title="Предыдущий трек"
            disabled={pending}
            onClick={() => void runPlayer("prev")}
          >
            <Icon name="SkipBack" className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "size-7 rounded-full",
              playing
                ? "bg-violet-500 text-white hover:bg-violet-600"
                : "text-muted-foreground hover:bg-background hover:text-foreground",
            )}
            aria-label={playing ? "Пауза" : "Воспроизвести"}
            title={playing ? "Пауза" : "Воспроизвести"}
            disabled={pending}
            onClick={() => void runPlayer(playing ? "pause" : "play")}
          >
            <Icon name={playing ? "Pause" : "Play"} className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-full text-muted-foreground hover:bg-background hover:text-foreground"
            aria-label="Следующий трек"
            title="Следующий трек"
            disabled={pending}
            onClick={() => void runPlayer("next")}
          >
            <Icon name="SkipForward" className="size-3.5" />
          </Button>
        </div>
      </div>

      {showVolume ? (
        <div className="mt-2">
          <RangeControl
            label="Громкость"
            value={volume === null ? 0 : Math.round(volume * 100)}
            min={0}
            max={100}
            step={10}
            format={(value) => `${Math.round(value)}%`}
            variant="capsule"
            tone="violet"
            disabled={pending}
            onCommit={(value) => void runPlayer("volume", value / 100)}
          />
        </div>
      ) : null}

      <form
        className="mt-2.5 flex w-full flex-col rounded-xl border border-border/80 bg-background/70 p-2 transition-colors focus-within:border-ring"
        onSubmit={onSubmit}
      >
        <div className="min-w-0 w-full">
          <VoiceInputTextarea
            value={text}
            onValueChange={setText}
            onVoiceInputActiveChange={setVoiceActive}
            rows={2}
            disabled={sending}
            placeholder={
              mode === "say"
                ? "Озвучить на колонке или надиктуйте…"
                : "Команда Алисе или надиктуйте…"
            }
            aria-label="Текст для Станции"
            className="block w-full min-h-[44px] resize-none border-0 bg-transparent p-0 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
            onKeyDown={onKeyDown}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border/50 pt-1.5">
          <div
            className="inline-flex items-center gap-0.5 rounded-lg bg-muted/70 p-0.5"
            role="group"
            aria-label="Режим отправки"
          >
            <button
              type="button"
              aria-pressed={mode === "say"}
              title="Озвучить текст голосом Алисы на колонке (TTS)"
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                mode === "say"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setMode("say")}
            >
              Сказать
            </button>
            <button
              type="button"
              aria-pressed={mode === "cmd"}
              title="Выполнить как голосовую команду Алисе (например: «включи музыку», «таймер 5 минут»)"
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                mode === "cmd"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setMode("cmd")}
            >
              Команда
            </button>
          </div>
          <Button
            type="submit"
            size="sm"
            variant={text.trim() !== "" && !voiceActive ? "default" : "ghost"}
            className="h-7 gap-1.5 rounded-lg px-2.5 text-[11px]"
            aria-label="Отправить"
            title={
              mode === "say"
                ? "Озвучить текст на Станции"
                : "Отправить команду Алисе"
            }
            disabled={sending || voiceActive || text.trim() === ""}
          >
            <Icon
              name={sending ? "Loader2" : "Send"}
              className={cn("size-3.5", sending && "animate-spin")}
            />
            <span>Отправить</span>
          </Button>
        </div>
      </form>
    </div>
  );
}

function statusLine(station: SmartHomeStation): string {
  const { title, subtitle, aliceState } = station.player;
  if (title !== null && title !== "") {
    return subtitle !== null && subtitle !== "" ? `${title} · ${subtitle}` : title;
  }
  if (aliceState === "SPEAKING") return "Говорит…";
  if (aliceState === "LISTENING") return "Слушает…";
  return "Не играет";
}
