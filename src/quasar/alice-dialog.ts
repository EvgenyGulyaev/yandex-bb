import { z } from "zod";

const MAX_ALICE_RESPONSE_LENGTH = 1024;

export const aliceDialogRequestSchema = z
  .object({
    version: z.string().default("1.0"),
    session: z.object({
      new: z.boolean().default(false),
      session_id: z.string().default(""),
      skill_id: z.string().default(""),
      user_id: z.string().optional(),
      user: z.object({ user_id: z.string() }).passthrough().optional(),
    }),
    request: z.object({
      command: z.string().default(""),
      original_utterance: z.string().default(""),
      type: z.string().default("SimpleUtterance"),
    }),
  })
  .passthrough();

export type AliceDialogRequest = z.infer<typeof aliceDialogRequestSchema>;

export interface AliceDialogResponse {
  response: {
    text: string;
    tts?: string;
    end_session: boolean;
  };
  version: string;
}

export function buildAliceResponse(
  text: string,
  options?: { endSession?: boolean; version?: string },
): AliceDialogResponse {
  const trimmed = text.trim().slice(0, MAX_ALICE_RESPONSE_LENGTH);
  return {
    response: { text: trimmed, tts: trimmed, end_session: options?.endSession ?? false },
    version: options?.version ?? "1.0",
  };
}

export function extractDialogUserId(req: AliceDialogRequest): string {
  return (req.session.user?.user_id ?? req.session.user_id ?? "").trim();
}

export type AliceIntent =
  | { kind: "ping" }
  | { kind: "empty" }
  | { kind: "exit" }
  | { kind: "status" }
  | { kind: "repeat" }
  | { kind: "stop" }
  | { kind: "message"; text: string };

const EXIT_PHRASES = new Set([
  "выход",
  "хватит",
  "пока",
  "закрой",
  "закрыть",
  "до свидания",
  "отбой",
]);

const STATUS_PHRASES = new Set([
  "какой тред",
  "активный тред",
  "текущий тред",
  "статус",
  "где я",
]);

const REPEAT_PHRASES = new Set([
  "повтори",
  "повтори ответ",
  "повтори последний ответ",
  "что он ответил",
]);

const STOP_PHRASES = new Set(["стоп", "останови", "останови тред", "прекрати"]);

const ALLOW_FOR_SESSION_PHRASES = new Set([
  "всегда разрешаю",
  "разрешаю на сессию",
  "разрешить на сессию",
  "разреши всегда",
  "да всегда",
]);

const ALLOW_ONCE_PHRASES = new Set([
  "да",
  "разрешаю",
  "разрешить",
  "разреши",
  "одобряю",
  "одобрить",
  "ок",
  "окей",
  "подтверждаю",
  "согласен",
  "можно",
  "давай",
]);

const DENY_PHRASES = new Set([
  "нет",
  "отмена",
  "отменить",
  "отклонить",
  "отклоняю",
  "запретить",
  "запрещаю",
  "не надо",
  "не разрешаю",
]);

const OPTION_ORDINALS: readonly (readonly string[])[] = [
  ["1", "первый", "первое"],
  ["2", "второй", "второе"],
  ["3", "третий", "третье"],
  ["4", "четвёртый", "четвертый", "четвёртое", "четвертое"],
];

function normalizePhrase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}]+$/u, "")
    .trim();
}

export function parseAliceIntent(req: AliceDialogRequest): AliceIntent {
  const command = req.request.command.trim();
  const original = req.request.original_utterance.trim();
  const normalized = normalizePhrase(original !== "" ? original : command);
  if (normalized === "") return { kind: "empty" };
  if (normalized === "ping") return { kind: "ping" };
  if (EXIT_PHRASES.has(normalized)) return { kind: "exit" };
  if (STATUS_PHRASES.has(normalized)) return { kind: "status" };
  if (REPEAT_PHRASES.has(normalized)) return { kind: "repeat" };
  if (STOP_PHRASES.has(normalized)) return { kind: "stop" };
  return { kind: "message", text: original !== "" ? original : command };
}

export function parseApprovalDecision(
  text: string,
): "allow_once" | "allow_for_session" | "deny" | null {
  const normalized = normalizePhrase(text);
  if (normalized === "") return null;
  if (ALLOW_FOR_SESSION_PHRASES.has(normalized)) return "allow_for_session";
  if (ALLOW_ONCE_PHRASES.has(normalized)) return "allow_once";
  if (DENY_PHRASES.has(normalized)) return "deny";
  return null;
}

export function matchQuestionOption(
  text: string,
  options: readonly { label: string }[],
): string | null {
  const normalized = normalizePhrase(text);
  if (normalized === "" || options.length === 0) return null;
  const ordinalIndex = OPTION_ORDINALS.findIndex((words) =>
    words.includes(normalized),
  );
  if (ordinalIndex >= 0) {
    const option = options[ordinalIndex];
    if (option !== undefined) return option.label;
  }
  for (const option of options) {
    const label = normalizePhrase(option.label);
    if (label === "") continue;
    if (label === normalized) return option.label;
    if (label.length >= 3 && normalized.length >= 3 && label.startsWith(normalized)) {
      return option.label;
    }
  }
  return null;
}
