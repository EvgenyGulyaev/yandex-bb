import type { NotifyReplyMode } from "../shared/schema";

const DEFAULT_SPEECH_LIMIT = 240;
const IDLE_SPEECH_LIMIT = 260;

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

export function formatThreadIdleSpeech(options: {
  threadTitle: string | null;
  lastAssistantText: string | null;
  mode: NotifyReplyMode;
  maxLength?: number;
}): string {
  const maxLength = options.maxLength ?? IDLE_SPEECH_LIMIT;
  const title = cleanThreadTitle(options.threadTitle);
  const fallback = title === "" ? "Тред завершён" : `Тред ${title} завершён`;
  if (options.mode === "status") return fallback;

  const prefix = title === "" ? "" : `${title}. `;
  const budget = Math.max(80, maxLength - prefix.length);
  const summary = options.lastAssistantText
    ? cleanMarkdownForSpeech(options.lastAssistantText, budget)
    : "";
  if (summary === "") return fallback;
  return `${prefix}${summary}`;
}

export function formatMessageSpeech(
  raw: string,
  maxLength = IDLE_SPEECH_LIMIT,
): string {
  return cleanMarkdownForSpeech(raw, maxLength);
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
