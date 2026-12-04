import { describe, expect, it } from "vitest";
import {
  MAX_ALICE_TTS_LENGTH,
  cleanMarkdownForSpeech,
  cleanThreadTitle,
  estimateSpeechDurationMs,
  formatMessageSpeech,
  formatThreadIdleSpeech,
  formatThreadStatusSpeech,
  splitTextIntoSpeechChunks,
} from "../src/quasar/speech-format";

describe("лимиты озвучки", () => {
  it("лимит Quasar v4 — 100 символов", () => {
    expect(MAX_ALICE_TTS_LENGTH).toBe(100);
  });
});

describe("cleanThreadTitle", () => {
  it("убирает markdown и обрезает длинный заголовок", () => {
    expect(cleanThreadTitle("**Проверка** `кода`")).toBe("Проверка кода");
    expect(cleanThreadTitle(null)).toBe("");
    expect(cleanThreadTitle("а".repeat(80)).endsWith("…")).toBe(true);
  });
});

describe("cleanMarkdownForSpeech", () => {
  it("удаляет блоки кода и оставляет текст вокруг", () => {
    expect(
      cleanMarkdownForSpeech("До\n```ts\nconst value = 1;\n```\nПосле"),
    ).toBe("До. После.");
  });

  it("убирает инлайн-код путей и хешей, но сохраняет короткие термины", () => {
    expect(cleanMarkdownForSpeech("Файл `src/index.ts` готов")).toBe(
      "Файл готов.",
    );
    expect(cleanMarkdownForSpeech("Хеш `abcdef0123456789` найден")).toBe(
      "Хеш найден.",
    );
    expect(cleanMarkdownForSpeech("Используй `fetch` здесь")).toBe(
      "Используй fetch здесь.",
    );
  });

  it("заменяет markdown-ссылки текстом и убирает технические пути", () => {
    expect(
      cleanMarkdownForSpeech("[Документация](https://example.com) готова"),
    ).toBe("Документация готова.");
    expect(
      cleanMarkdownForSpeech("[src/index.ts](https://example.com) готов"),
    ).toBe("index готов.");
  });

  it("удаляет URL, UNIX-пути и BB-директивы", () => {
    expect(cleanMarkdownForSpeech("Смотри https://example.com теперь")).toBe(
      "Смотри теперь.",
    );
    expect(
      cleanMarkdownForSpeech("Файл /Users/evgeny/file.ts открыт"),
    ).toBe("Файл открыт.");
    expect(
      cleanMarkdownForSpeech("Итог::inline-vis{chart} готов @thread:thr_abc#msg=1"),
    ).toBe("Итог готов.");
  });

  it("превращает заголовки, списки и абзацы в предложения", () => {
    expect(
      cleanMarkdownForSpeech("## Итоги\n- Сделали раз\n- Сделали два"),
    ).toBe("Итоги. Сделали раз. Сделали два.");
  });

  it("обрезает по предложениям, укладываясь в лимит", () => {
    const text =
      "Короткое первое предложение. Второе предложение тоже короткое. Третье предложение лишнее.";
    expect(cleanMarkdownForSpeech(text, 63)).toBe(
      "Короткое первое предложение. Второе предложение тоже короткое.",
    );
  });

  it("обрезает по границе слова с многоточием", () => {
    const result = cleanMarkdownForSpeech(
      "Это очень длинное предложение без точек которое нужно обрезать",
      30,
    );
    expect(result.endsWith("…")).toBe(true);
    expect(result.length).toBeLessThanOrEqual(30);
  });
});

describe("formatThreadIdleSpeech", () => {
  it("в режиме status читает только статус треда", () => {
    expect(
      formatThreadIdleSpeech({
        threadTitle: "**Проверка**",
        lastAssistantText: "Готово.",
        mode: "status",
      }),
    ).toBe("Тред Проверка завершён");
  });

  it("в режиме summary озвучивает сам ответ без префикса заголовка", () => {
    expect(
      formatThreadIdleSpeech({
        threadTitle: "Задача",
        lastAssistantText: "## Готово\nВсё проверено.",
        mode: "summary",
      }),
    ).toBe("Готово. Всё проверено.");
  });

  it("возвращает статус, если в ответе только код", () => {
    expect(
      formatThreadIdleSpeech({
        threadTitle: "Задача",
        lastAssistantText: "```ts\nconst value = 1;\n```",
        mode: "summary",
      }),
    ).toBe("Тред Задача завершён");
  });

  it("ограничивает длину ответа 100 символами", () => {
    const text = "Очень длинное предложение без знаков препинания ".repeat(20);
    const result = formatThreadIdleSpeech({
      threadTitle: "Очень длинный заголовок треда для проверки ограничения",
      lastAssistantText: text,
      mode: "summary",
    });
    expect(result.length).toBeLessThanOrEqual(MAX_ALICE_TTS_LENGTH);
  });

  it("фолбэк статуса тоже укладывается в 100 символов", () => {
    const result = formatThreadIdleSpeech({
      threadTitle: "Заголовок треда который точно длиннее ста символов вместе с фразой статуса озвучки",
      lastAssistantText: null,
      mode: "summary",
    });
    expect(result.length).toBeLessThanOrEqual(MAX_ALICE_TTS_LENGTH);
    expect(result.startsWith("Тред ")).toBe(true);
  });
});

describe("formatThreadStatusSpeech", () => {
  it("строит фразы для idle, failed и interaction", () => {
    expect(formatThreadStatusSpeech("idle", "Работа")).toBe(
      "Тред Работа завершён",
    );
    expect(formatThreadStatusSpeech("failed", "Работа")).toBe(
      "Ошибка в треде Работа",
    );
    expect(formatThreadStatusSpeech("interaction", "Работа")).toBe(
      "Тред Работа ждёт вашего ответа",
    );
    expect(formatThreadStatusSpeech("idle", null)).toBe("Тред завершён");
  });

  it("всегда укладывается в 100 символов даже с очень длинным названием", () => {
    const longTitle = "Очень длинное название треда ".repeat(10);
    for (const kind of ["idle", "failed", "interaction"] as const) {
      const result = formatThreadStatusSpeech(kind, longTitle);
      expect(result.length).toBeLessThanOrEqual(MAX_ALICE_TTS_LENGTH);
    }
  });
});

describe("splitTextIntoSpeechChunks", () => {
  it("короткий текст отдаёт одним чанком", () => {
    expect(splitTextIntoSpeechChunks("Свет включён.")).toEqual([
      "Свет включён.",
    ]);
  });

  it("длинный текст режет на 2–3 чанка не длиннее 100 символов", () => {
    const text = [
      "Первое предложение про включённый свет в кухне и коридоре.",
      "Второе предложение про розетки и выключенный телевизор.",
      "Третье предложение про сценарии и утренний будильник.",
      "Четвёртое предложение лишнее и не должно попасть в озвучку.",
    ].join(" ");
    const chunks = splitTextIntoSpeechChunks(text);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.length).toBeLessThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(100);
    }
    expect(chunks.join(" ").length).toBeLessThanOrEqual(280);
  });

  it("режет одно сверхдлинное предложение по границе слова", () => {
    const chunks = splitTextIntoSpeechChunks("слово ".repeat(60).trim());
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(100);
    }
  });

  it("текст только из кода даёт пустой список", () => {
    expect(splitTextIntoSpeechChunks("```ts\nconst value = 1;\n```")).toEqual(
      [],
    );
  });
});

describe("estimateSpeechDurationMs", () => {
  it("держит паузу в разумных границах", () => {
    expect(estimateSpeechDurationMs("")).toBe(2_000);
    expect(estimateSpeechDurationMs("я".repeat(100))).toBe(8_000);
    expect(estimateSpeechDurationMs("я".repeat(500))).toBe(9_000);
  });
});

describe("formatMessageSpeech", () => {
  it("очищает сообщение перед озвучкой", () => {
    expect(formatMessageSpeech("## Привет\nВсем **мир**")).toBe(
      "Привет. Всем мир.",
    );
  });
});
