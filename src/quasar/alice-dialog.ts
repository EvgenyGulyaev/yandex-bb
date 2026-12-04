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

export interface SelectableDialogThread {
  id: string;
  title: string;
}

export type ThreadSwitchTarget =
  | { kind: "index"; index: number }
  | { kind: "query"; query: string };

export type AliceIntent =
  | { kind: "ping" }
  | { kind: "empty" }
  | { kind: "exit" }
  | { kind: "status" }
  | { kind: "repeat" }
  | { kind: "stop" }
  | { kind: "list_threads" }
  | { kind: "switch_thread"; target: ThreadSwitchTarget }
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
  "какой диалог",
  "активный диалог",
  "текущий диалог",
  "статус",
  "где я",
]);

const LIST_THREADS_PHRASES = new Set([
  "список тредов",
  "какие треды",
  "мои треды",
  "список диалогов",
  "какие диалоги",
  "мои диалоги",
  "треды",
  "диалоги",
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

const THREAD_ORDINALS: readonly (readonly string[])[] = [
  ["1", "первый", "первое", "первую", "один"],
  ["2", "второй", "второе", "вторую", "два"],
  ["3", "третий", "третье", "третью", "три"],
  [
    "4",
    "четвёртый",
    "четвертый",
    "четвёртое",
    "четвертое",
    "четвёртую",
    "четвертую",
    "четыре",
  ],
  ["5", "пятый", "пятое", "пятую", "пять"],
  ["6"],
  ["7"],
  ["8"],
  ["9"],
  ["10"],
];

const SWITCH_VERB_PATTERN =
  /^(переключи(?:сь)?|выбери|открой|перейди)(?:\s+на)?\s+(.+)$/u;
const THREAD_NOUN_PATTERN = /^(?:тред|диалог)(?:\s+номер)?\s+(.+)$/u;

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

function threadOrdinalIndex(raw: string): number | null {
  const normalized = normalizePhrase(raw);
  if (normalized === "") return null;
  const index = THREAD_ORDINALS.findIndex((words) => words.includes(normalized));
  return index >= 0 ? index : null;
}

function targetFromArgument(
  argument: string,
  allowShortQuery: boolean,
): ThreadSwitchTarget | null {
  const trimmed = argument.trim();
  if (trimmed === "") return null;
  const index = threadOrdinalIndex(trimmed);
  if (index !== null) return { kind: "index", index };
  if (!allowShortQuery) return null;
  if (trimmed.split(" ").length > 4) return null;
  return { kind: "query", query: trimmed };
}

function parseSwitchTarget(normalized: string): ThreadSwitchTarget | null {
  const verbMatch = SWITCH_VERB_PATTERN.exec(normalized);
  if (verbMatch !== null) {
    const verb = verbMatch[1] ?? "";
    const rest = (verbMatch[2] ?? "").trim();
    const nounMatch = THREAD_NOUN_PATTERN.exec(rest);
    const argument = nounMatch !== null ? (nounMatch[1] ?? "") : rest;
    // «переключи…» — свободная форма, остальные глаголы требуют явного «тред/диалог».
    const allowShortQuery = verb.startsWith("переключи") || nounMatch !== null;
    return targetFromArgument(argument, allowShortQuery);
  }
  const nounOnly = THREAD_NOUN_PATTERN.exec(normalized);
  if (nounOnly !== null) {
    return targetFromArgument(nounOnly[1] ?? "", true);
  }
  return null;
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
  if (LIST_THREADS_PHRASES.has(normalized)) return { kind: "list_threads" };
  const target = parseSwitchTarget(normalized);
  if (target !== null) return { kind: "switch_thread", target };
  return { kind: "message", text: original !== "" ? original : command };
}

export function matchThreadByTarget(
  threads: readonly SelectableDialogThread[],
  target: ThreadSwitchTarget,
): SelectableDialogThread | null {
  if (target.kind === "index") return threads[target.index] ?? null;
  const query = normalizePhrase(target.query);
  if (query === "") return null;
  const exact = threads.find((thread) => normalizePhrase(thread.title) === query);
  if (exact !== undefined) return exact;
  const substring = threads.find((thread) =>
    normalizePhrase(thread.title).includes(query),
  );
  if (substring !== undefined) return substring;
  if (query.length < 3) return null;
  const byWord = threads.find((thread) =>
    normalizePhrase(thread.title)
      .split(" ")
      .some((word) => word.startsWith(query)),
  );
  return byWord ?? null;
}

export function formatThreadListForAlice(
  threads: readonly SelectableDialogThread[],
  activeThreadId: string | null,
): string {
  if (threads.length === 0) {
    return "Нет тредов с включённой Алисой. Включи Алису на нужном треде в БиБи.";
  }
  const first = threads[0];
  if (threads.length === 1 && first !== undefined) {
    return `Сейчас активен один тред: ${first.title}.`;
  }
  const list = threads
    .slice(0, 5)
    .map(
      (thread, index) =>
        `${index + 1} — ${thread.title}${thread.id === activeThreadId ? " (активный)" : ""}`,
    )
    .join("; ");
  return `Доступные треды: ${list}. Скажи: переключи на второй.`;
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
