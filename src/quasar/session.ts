import { RateLimitError } from "../provider/official-yandex";

const DEFAULT_TIMEOUT_MS = 10_000;
const IOT_PAGE_URL = "https://yandex.ru/iot";
const TOKEN_BY_SESSION_URL =
  "https://mobileproxy.passport.yandex.net/1/bundle/oauth/token_by_sessionid";
const MUSIC_TOKEN_URL = "https://oauth.mobile.yandex.net/1/token";
const GLAGOL_TOKEN_URL = "https://quasar.yandex.net/glagol/token";

const X_TOKEN_CLIENT_ID = "c0ebe342af7d48fbbbfcf2d2eedb8f9e";
const X_TOKEN_CLIENT_SECRET = "ad0a908f0aa341a182a37ecd75bc319e";
const MUSIC_CLIENT_ID = "23cabbbdc6cd418abb4b39c32c41195d";
const MUSIC_CLIENT_SECRET = "53bc75238f0c4d08a118e51fe9203300";

const SESSION_EXPIRED_MESSAGE =
  "Сессия Quasar истекла — обновите cookie Яндекса в настройках.";
const SERVICE_UNAVAILABLE_MESSAGE = "Сервис Quasar временно недоступен.";
const RATE_LIMIT_MESSAGE =
  "Превышен лимит запросов к Quasar. Повторите через несколько секунд.";
const TIMEOUT_MESSAGE = "Таймаут запроса к сервису Quasar.";
const NETWORK_MESSAGE = "Не удалось подключиться к сервису Quasar.";

export class QuasarHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "QuasarHttpError";
    this.status = status;
  }
}

export interface CookieParseResult {
  cookieHeader: string;
  host: string;
}

interface CopyCookieEntry {
  name: string;
  value: string;
  domain?: string;
}

export function parseCookieInput(raw: string): CookieParseResult {
  const trimmed = raw.trim();
  if (trimmed === "") {
    throw new Error(
      "В cookie отсутствует Session_id. Скопируйте cookies со страницы yandex.ru/quasar или yandex.ru/iot.",
    );
  }

  let cookieHeader: string;
  let host = "passport.yandex.ru";

  if (trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(
        "Не удалось разобрать JSON с cookies. Скопируйте cookies заново.",
      );
    }
    if (!Array.isArray(parsed)) {
      throw new Error(
        "Не удалось разобрать JSON с cookies. Скопируйте cookies заново.",
      );
    }
    const pairs: string[] = [];
    for (const entry of parsed) {
      const cookie = cookieEntryOf(entry);
      if (cookie === null) continue;
      pairs.push(`${cookie.name}=${cookie.value}`);
      if (host === "passport.yandex.ru" && cookie.domain !== undefined) {
        const domain = cookie.domain.replace(/^\./u, "");
        if (domain.includes("yandex.")) host = domain;
      }
    }
    cookieHeader = pairs.join("; ");
  } else {
    cookieHeader = trimmed;
  }

  if (cookieHeader === "" || !/(?:^|;\s*)Session_id=/u.test(cookieHeader)) {
    throw new Error(
      "В cookie отсутствует Session_id. Скопируйте cookies со страницы yandex.ru/quasar или yandex.ru/iot.",
    );
  }

  return { cookieHeader, host };
}

function cookieEntryOf(entry: unknown): CopyCookieEntry | null {
  if (typeof entry !== "object" || entry === null) return null;
  const record = entry as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name === "") return null;
  if (typeof record.value !== "string") return null;
  return {
    name: record.name,
    value: record.value,
    ...(typeof record.domain === "string"
      ? { domain: record.domain }
      : {}),
  };
}

export interface QuasarSessionOptions {
  rawCookie: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class QuasarSession {
  readonly cookieHeader: string;
  readonly host: string;

  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private csrfToken: string | null = null;
  private xToken: string | null = null;
  private musicToken: string | null = null;

  constructor(options: QuasarSessionOptions) {
    const parsed = parseCookieInput(options.rawCookie);
    this.cookieHeader = parsed.cookieHeader;
    this.host = parsed.host;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  sanitize(message: string): string {
    let result = message;
    if (this.cookieHeader !== "") {
      result = result.split(this.cookieHeader).join("***");
    }
    for (const part of this.cookieHeader.split(";")) {
      const separator = part.indexOf("=");
      if (separator === -1) continue;
      const value = part.slice(separator + 1).trim();
      if (value.length >= 4) result = result.split(value).join("***");
    }
    result = result.replace(/Session_id=[^;\s"']+/giu, "Session_id=***");
    if (this.xToken !== null) result = result.split(this.xToken).join("***");
    if (this.musicToken !== null) {
      result = result.split(this.musicToken).join("***");
    }
    result = result.replace(/Bearer\s+[^\s"']+/giu, "Bearer ***");
    result = result.replace(/OAuth\s+[^\s"']+/giu, "OAuth ***");
    return result.slice(0, 300);
  }

  async getCsrfToken(signal?: AbortSignal): Promise<string> {
    if (this.csrfToken !== null) return this.csrfToken;
    const response = await this.fetchWithTimeout(
      IOT_PAGE_URL,
      {
        method: "GET",
        headers: {
          Cookie: this.cookieHeader,
          Accept: "text/html,application/xhtml+xml",
        },
      },
      signal,
    );
    if (!response.ok) throw statusError(response.status);
    const body = await response.text();
    const match = /"csrfToken2":"([^"]+)"/u.exec(body);
    if (match === null || match[1] === undefined) {
      throw new Error(
        "Не удалось получить CSRF-токен Quasar. Проверьте cookie Яндекса.",
      );
    }
    this.csrfToken = match[1];
    return this.csrfToken;
  }

  async requestJson(
    method: string,
    url: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const upper = method.toUpperCase();
    const withCsrf = upper === "POST" || upper === "PUT";

    const attempt = async (): Promise<unknown> => {
      const headers: Record<string, string> = {
        Cookie: this.cookieHeader,
        Accept: "application/json",
      };
      if (withCsrf) {
        if (body !== undefined) headers["Content-Type"] = "application/json";
        headers["x-csrf-token"] = await this.getCsrfToken(signal);
      }
      const response = await this.fetchWithTimeout(
        url,
        {
          method: upper,
          headers,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        signal,
      );
      if (withCsrf && response.status === 403) {
        this.csrfToken = null;
        throw new CsrfRetryError();
      }
      if (!response.ok) throw statusError(response.status);
      return readJson(response);
    };

    try {
      return await attempt();
    } catch (cause) {
      if (cause instanceof CsrfRetryError) return attempt();
      throw cause;
    }
  }

  async getGlagolToken(
    deviceId: string,
    platform: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const xToken = await this.ensureXToken(signal);
    let musicToken = await this.ensureMusicToken(xToken, signal);
    const requestToken = async (token: string): Promise<string> => {
      const url = `${GLAGOL_TOKEN_URL}?device_id=${encodeURIComponent(
        deviceId,
      )}&platform=${encodeURIComponent(platform)}`;
      const response = await this.fetchWithTimeout(
        url,
        {
          method: "GET",
          headers: {
            Authorization: `OAuth ${token}`,
            Accept: "application/json",
          },
        },
        signal,
      );
      if (!response.ok) throw statusError(response.status);
      const payload = await readJson(response);
      const value = asString(asRecord(payload)?.token);
      if (value === null) {
        throw new Error("Сервис Quasar не выдал токен Glagol.");
      }
      return value;
    };

    try {
      return await requestToken(musicToken);
    } catch (cause) {
      if (cause instanceof QuasarHttpError && cause.status === 403) {
        this.musicToken = null;
        musicToken = await this.ensureMusicToken(xToken, signal);
        return requestToken(musicToken);
      }
      throw cause;
    }
  }

  private async ensureXToken(signal?: AbortSignal): Promise<string> {
    if (this.xToken !== null) return this.xToken;
    const payload = await this.postForm(
      TOKEN_BY_SESSION_URL,
      {
        client_id: X_TOKEN_CLIENT_ID,
        client_secret: X_TOKEN_CLIENT_SECRET,
      },
      {
        "Ya-Client-Host": this.host,
        "Ya-Client-Cookie": this.cookieHeader,
      },
      signal,
    );
    const token = asString(asRecord(payload)?.access_token);
    if (token === null) {
      throw new Error(
        "Не удалось получить токен Яндекса. Проверьте cookie в настройках.",
      );
    }
    this.xToken = token;
    return token;
  }

  private async ensureMusicToken(
    xToken: string,
    signal?: AbortSignal,
  ): Promise<string> {
    if (this.musicToken !== null) return this.musicToken;
    const payload = await this.postForm(
      MUSIC_TOKEN_URL,
      {
        grant_type: "x-token",
        access_token: xToken,
        client_id: MUSIC_CLIENT_ID,
        client_secret: MUSIC_CLIENT_SECRET,
      },
      {},
      signal,
    );
    const token = asString(asRecord(payload)?.access_token);
    if (token === null) {
      throw new Error("Не удалось получить токен Музыки Яндекса.");
    }
    this.musicToken = token;
    return token;
  }

  private async postForm(
    url: string,
    params: Record<string, string>,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const body = new URLSearchParams(params).toString();
    const response = await this.fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          ...extraHeaders,
        },
        body,
      },
      signal,
    );
    if (!response.ok) throw statusError(response.status);
    return readJson(response);
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const forwardAbort = (): void => controller.abort();
    if (signal !== undefined) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", forwardAbort, { once: true });
    }
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch {
      if (controller.signal.aborted) throw new Error(TIMEOUT_MESSAGE);
      throw new Error(NETWORK_MESSAGE);
    } finally {
      clearTimeout(timer);
      if (signal !== undefined) signal.removeEventListener("abort", forwardAbort);
    }
  }
}

class CsrfRetryError extends Error {
  constructor() {
    super("csrf retry");
    this.name = "CsrfRetryError";
  }
}

function statusError(status: number): Error {
  if (status === 401 || status === 403) {
    return new QuasarHttpError(status, SESSION_EXPIRED_MESSAGE);
  }
  if (status === 429) return new RateLimitError(RATE_LIMIT_MESSAGE);
  if (status >= 500) {
    return new QuasarHttpError(status, SERVICE_UNAVAILABLE_MESSAGE);
  }
  return new QuasarHttpError(status, `Сервис Quasar вернул ошибку ${status}.`);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new Error("Сервис Quasar вернул некорректный ответ.");
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
