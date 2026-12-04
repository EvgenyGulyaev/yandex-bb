import type { NotifyReplyMode } from "../shared/schema";

export const MAX_ALICE_TTS_LENGTH = 100;

const DEFAULT_SPEECH_LIMIT = MAX_ALICE_TTS_LENGTH;
const CHUNK_TOTAL_LIMIT = 280;
const MAX_CHUNKS = 3;

export function cleanThreadTitle(raw: string | null): string {
  if (raw === null) return "";
  const cleaned = raw
    .replace(/```[\s\S]*?```/gu, " ")
    .replace(/[*_`#>~|\[\]{}]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return cleaned.length > 60 ? `${cleaned.slice(0, 59)}…` : cleaned;
}

export function cleanMarkdownForSpeech(
  raw: string,
  maxLength = DEFAULT_SPEECH_LIMIT,
): string {
  let text = raw
    .replace(/```[\s\S]*?```/gu, " ")
    .replace(/~~~[\s\S]*?~~~/gu, " ")
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/::[A-Za-z0-9_-]+\{[^}]*\}/gu, " ")
    .replace(/@thread:thr_[a-z0-9_#=-]+/giu, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, " ")
    .replace(/\[([^\]]*)\]\(([^)]*)\)/gu, (_match, label: string) =>
      labelForSpeech(label),
    )
    .replace(/(?:https?|file):\/\/\S+/giu, " ")
    .replace(/(?<!\w)\/(?:Users|home|var|tmp|opt|etc|usr)\/\S+/gu, " ")
    .replace(/`([^`]*)`/gu, (_match, code: string) => {
      const value = code.trim();
      if (
        value.length > 32 ||
        value.includes("/") ||
        value.includes("::") ||
        /[0-9a-f]{12,}/iu.test(value)
      ) {
        return " ";
      }
      return value;
    });

  text = text
    .split(/\r?\n/u)
    .map((line) => cleanLine(line))
    .filter((line) => line !== "")
    .join(" ");

  text = text
    .replace(/\.{2,}/gu, ".")
    .replace(/,\s*,/gu, ",")
    .replace(/,\s*\./gu, ".")
    .replace(/\.\s*,/gu, ".")
    .replace(/([!?;:])\1+/gu, "$1")
    .replace(/\s+([.,!?;:])/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();

  return clampSpeech(text, maxLength);
}

export interface SpeechChunkOptions {
  maxChunkLength?: number;
  maxChunks?: number;
  maxTotalLength?: number;
}

export function splitTextIntoSpeechChunks(
  raw: string,
  options?: SpeechChunkOptions,
): string[] {
  const maxChunkLength = options?.maxChunkLength ?? MAX_ALICE_TTS_LENGTH;
  const maxChunks = options?.maxChunks ?? MAX_CHUNKS;
  const maxTotalLength = options?.maxTotalLength ?? CHUNK_TOTAL_LIMIT;
  const cleaned = cleanMarkdownForSpeech(raw, maxTotalLength);
  if (cleaned === "") return [];
  if (cleaned.length <= maxChunkLength) return [cleaned];

  const sentences = cleaned.split(/(?<=[.!?…])\s+/u);
  const chunks: string[] = [];
  let current = "";

  const flush = (): void => {
    const value = current.trim();
    if (value !== "") chunks.push(value);
    current = "";
  };

  for (const sentence of sentences) {
    if (chunks.length >= maxChunks) break;
    if (sentence.length > maxChunkLength) {
      flush();
      for (const piece of splitLongSentence(sentence, maxChunkLength)) {
        if (chunks.length >= maxChunks) break;
        chunks.push(piece);
      }
      continue;
    }
    const candidate = current === "" ? sentence : `${current} ${sentence}`;
    if (candidate.length <= maxChunkLength) {
      current = candidate;
      continue;
    }
    flush();
    current = sentence;
  }

  if (chunks.length < maxChunks) flush();
  return chunks.filter((chunk) => chunk !== "");
}

export function formatThreadStatusSpeech(
  kind: "idle" | "failed" | "interaction",
  threadTitle: string | null,
  maxLength = MAX_ALICE_TTS_LENGTH,
): string {
  const phrase = (title: string): string => {
    if (kind === "idle") {
      return title === "" ? "Тред завершён" : `Тред ${title} завершён`;
    }
    if (kind === "failed") {
      return title === "" ? "Ошибка в треде" : `Ошибка в треде ${title}`;
    }
    return title === ""
      ? "Тред ждёт вашего ответа"
      : `Тред ${title} ждёт вашего ответа`;
  };

  const title = cleanThreadTitle(threadTitle);
  const whole = phrase(title);
  if (whole.length <= maxLength) return whole;

  // ponytail: бинарный поиск по длине заголовка — фраза монотонна по длине.
  let low = 0;
  let high = title.length;
  let best = phrase("");
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = phrase(truncateWithEllipsis(title, middle));
    if (candidate.length <= maxLength) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

export function formatThreadIdleSpeech(options: {
  threadTitle: string | null;
  lastAssistantText: string | null;
  mode: NotifyReplyMode;
  maxLength?: number;
}): string {
  const maxLength = options.maxLength ?? MAX_ALICE_TTS_LENGTH;
  const fallback = formatThreadStatusSpeech(
    "idle",
    options.threadTitle,
    maxLength,
  );
  if (options.mode === "status") return fallback;

  const summary = options.lastAssistantText
    ? cleanMarkdownForSpeech(options.lastAssistantText, maxLength)
    : "";
  if (summary === "") return fallback;
  return summary;
}

export function formatMessageSpeech(
  raw: string,
  maxLength = MAX_ALICE_TTS_LENGTH,
): string {
  return cleanMarkdownForSpeech(raw, maxLength);
}

export function estimateSpeechDurationMs(text: string): number {
  return Math.min(9_000, Math.max(2_000, Math.round(text.length * 72 + 800)));
}

function splitLongSentence(sentence: string, maxChunkLength: number): string[] {
  const words = sentence.split(/\s+/u).filter((word) => word !== "");
  const pieces: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (candidate.length <= maxChunkLength) {
      current = candidate;
      continue;
    }
    if (current !== "") pieces.push(current);
    current = word.length > maxChunkLength ? word.slice(0, maxChunkLength) : word;
  }
  if (current !== "") pieces.push(current);

  return pieces.map((piece) => {
    if (piece.length <= maxChunkLength) return piece;
    return piece.slice(0, maxChunkLength);
  });
}

function truncateWithEllipsis(text: string, limit: number): string {
  if (limit <= 0) return "";
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

function labelForSpeech(label: string): string {
  const value = label.trim();
  if (value === "") return " ";
  const technical =
    /^[a-z][a-z0-9+.-]*:\/\//iu.test(value) ||
    value.startsWith("/") ||
    value.includes("/");
  if (!technical) return value;

  const path = value.split(/[?#]/u)[0] ?? "";
  const base = path.replace(/\/+$/u, "").split("/").pop() ?? "";
  if (base === "" || /^[0-9a-f]{12,}$/iu.test(base)) return " ";
  const withoutExtension = base.replace(/\.[A-Za-z0-9]{1,8}$/u, "");
  return withoutExtension === "" ? " " : withoutExtension;
}

function cleanLine(raw: string): string {
  let line = raw.trim();
  if (line === "") return "";
  line = line
    .replace(/^#{1,6}\s+/u, "")
    .replace(/^>\s?/u, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+/u, "")
    .replace(/\|/gu, " ")
    .replace(/[*_~]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (line === "") return "";
  if (!/[.!?…:;]$/u.test(line)) line += ".";
  return line;
}

function clampSpeech(text: string, maxLength: number): string {
  if (text === "" || text.length <= maxLength) return text;

  const sentences = text.split(/(?<=[.!?…])\s+/u);
  const picked: string[] = [];
  let length = 0;
  for (const sentence of sentences) {
    if (picked.length >= 2) break;
    const candidate = length + (picked.length === 0 ? 0 : 1) + sentence.length;
    if (candidate > maxLength) break;
    picked.push(sentence);
    length = candidate;
  }
  if (picked.length > 0 && (picked[0]?.length ?? 0) >= 25) {
    return picked.join(" ");
  }

  const head = text.slice(0, Math.max(0, maxLength - 1));
  const boundary = head.search(/\s+\S*$/u);
  const cut = boundary === -1 ? head : head.slice(0, boundary);
  return `${cut.trimEnd()}…`;
}
