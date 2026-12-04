import { describe, expect, it, vi } from "vitest";
import { summarizeForSpeechWithLlm } from "../src/quasar/llm-summary";

const SHORT_TEXT = "Свет в кухне включён.";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("summarizeForSpeechWithLlm", () => {
  it("короткий текст не дёргает fetchImpl", async () => {
    const fetchImpl = vi.fn();
    const result = await summarizeForSpeechWithLlm({
      baseUrl: "https://api.example.com/v1",
      model: "model-1",
      apiKey: "secret-key",
      text: SHORT_TEXT,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toBe(SHORT_TEXT);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("длинный текст отправляет POST на /chat/completions и чистит ответ", async () => {
    const longText = "Очень длинный ответ ассистента. ".repeat(20);
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: "«**Свет включён, розетки работают.**»",
            },
          },
        ],
      }),
    );

    const result = await summarizeForSpeechWithLlm({
      baseUrl: "https://api.example.com/v1/",
      model: "model-1",
      apiKey: "secret-key",
      text: longText,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer secret-key",
    );
    const body = JSON.parse(String(init.body)) as {
      model: string;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe("model-1");
    expect(body.messages[0]?.role).toBe("system");
    expect(body.messages[1]?.content.length).toBeLessThanOrEqual(1200);
    expect(result).toBe("Свет включён, розетки работают.");
    expect(result?.length).toBeLessThanOrEqual(100);
  });

  it("не добавляет Authorization без ключа", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: "Готово." } }] }),
    );
    await summarizeForSpeechWithLlm({
      baseUrl: "http://localhost:11434/v1",
      model: "llama",
      text: "Длинный текст без ключа. ".repeat(20),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("возвращает null при HTTP 500", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "boom" }, 500));
    const result = await summarizeForSpeechWithLlm({
      baseUrl: "https://api.example.com/v1",
      model: "model-1",
      text: "Длинный текст для выжимки. ".repeat(20),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toBeNull();
  });

  it("возвращает null при невалидном URL, пустой модели и пустом тексте", async () => {
    const fetchImpl = vi.fn();
    const asFetch = fetchImpl as unknown as typeof fetch;
    await expect(
      summarizeForSpeechWithLlm({
        baseUrl: "ftp://api.example.com",
        model: "model-1",
        text: SHORT_TEXT,
        fetchImpl: asFetch,
      }),
    ).resolves.toBeNull();
    await expect(
      summarizeForSpeechWithLlm({
        baseUrl: "",
        model: "model-1",
        text: SHORT_TEXT,
        fetchImpl: asFetch,
      }),
    ).resolves.toBeNull();
    await expect(
      summarizeForSpeechWithLlm({
        baseUrl: "https://api.example.com/v1",
        model: "  ",
        text: SHORT_TEXT,
        fetchImpl: asFetch,
      }),
    ).resolves.toBeNull();
    await expect(
      summarizeForSpeechWithLlm({
        baseUrl: "https://api.example.com/v1",
        model: "model-1",
        text: "```ts\nconst value = 1;\n```",
        fetchImpl: asFetch,
      }),
    ).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("возвращает null по таймауту без броска", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );
    const result = await summarizeForSpeechWithLlm({
      baseUrl: "https://api.example.com/v1",
      model: "model-1",
      apiKey: "secret-key",
      text: "Длинный текст для таймаута. ".repeat(20),
      timeoutMs: 10,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toBeNull();
  });
});
