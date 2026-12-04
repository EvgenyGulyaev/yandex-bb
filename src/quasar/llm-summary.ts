import { cleanMarkdownForSpeech } from "./speech-format";

const DEFAULT_MAX_LENGTH = 100;
const DEFAULT_TIMEOUT_MS = 6_000;
const INPUT_LIMIT = 1_200;
const PROMPT_LENGTH = 95;

const SYSTEM_PROMPT =
  "Сожми ответ ИИ-ассистента в одну короткую разговорную русскую фразу для голосовой озвучки на колонке Алиса: строго не длиннее 95 символов, без markdown, кода, кавычек, ссылок и вводных слов, только суть.";

export interface LlmSummaryOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  text: string;
  maxLength?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export async function summarizeForSpeechWithLlm(
  options: LlmSummaryOptions,
): Promise<string | null> {
  const endpoint = chatCompletionsUrl(options.baseUrl);
  const model = options.model.trim();
  if (endpoint === null || model === "") return null;

  const cleaned = cleanMarkdownForSpeech(options.text, INPUT_LIMIT);
  if (cleaned === "") return null;
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH;
  if (cleaned.length <= PROMPT_LENGTH) return cleaned;

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const onAbort = (): void => controller.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const apiKey = options.apiKey?.trim() ?? "";
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey === "" ? {} : { Authorization: `Bearer ${apiKey}` }),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 60,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: cleaned },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json();
    const content = firstMessageContent(payload);
    if (content === null) return null;
    const summary = stripOuterQuotes(
      cleanMarkdownForSpeech(stripOuterQuotes(content.trim()), maxLength),
    );
    return summary === "" ? null : summary;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function chatCompletionsUrl(rawBaseUrl: string): string | null {
  const base = rawBaseUrl.trim().replace(/\/+$/u, "");
  if (base === "") return null;
  const endpoint = base.endsWith("/chat/completions")
    ? base
    : `${base}/chat/completions`;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return endpoint;
}

function firstMessageContent(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0];
  if (typeof first !== "object" || first === null) return null;
  const message = (first as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) return null;
  const content = (message as { content?: unknown }).content;
  return typeof content === "string" ? content : null;
}

function stripOuterQuotes(text: string): string {
  return text
    .replace(/^[«»"'“”„]+/u, "")
    .replace(/[«»"'“”„]+$/u, "")
    .trim();
}
