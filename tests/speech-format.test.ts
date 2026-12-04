import { describe, expect, it } from "vitest";
import {
  cleanMarkdownForSpeech,
  cleanThreadTitle,
  formatMessageSpeech,
  formatThreadIdleSpeech,
} from "../src/quasar/speech-format";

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

  it("в режиме summary добавляет краткий ответ", () => {
    expect(
      formatThreadIdleSpeech({
        threadTitle: "Задача",
        lastAssistantText: "## Готово\nВсё проверено.",
        mode: "summary",
      }),
    ).toBe("Задача. Готово. Всё проверено.");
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

  it("ограничивает общую длину 260 символами", () => {
    const text = "Очень длинное предложение без знаков препинания ".repeat(20);
    const result = formatThreadIdleSpeech({
      threadTitle: "Очень длинный заголовок треда для проверки ограничения",
      lastAssistantText: text,
      mode: "summary",
    });
    expect(result.length).toBeLessThanOrEqual(260);
  });
});

describe("formatMessageSpeech", () => {
  it("очищает сообщение перед озвучкой", () => {
    expect(formatMessageSpeech("## Привет\nВсем **мир**")).toBe(
      "Привет. Всем мир.",
    );
  });
});
