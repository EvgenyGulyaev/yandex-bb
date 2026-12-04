import { describe, expect, it } from "vitest";
import {
  aliceDialogRequestSchema,
  buildAliceResponse,
  extractDialogUserId,
  matchQuestionOption,
  parseAliceIntent,
  parseApprovalDecision,
} from "../src/quasar/alice-dialog";

function parse(raw: unknown) {
  const parsed = aliceDialogRequestSchema.safeParse(raw);
  if (!parsed.success) throw new Error("payload не разобран");
  return parsed.data;
}

function request(command: string, original = command) {
  return parse({
    session: { new: false, session_id: "s", skill_id: "sk" },
    request: { command, original_utterance: original },
  });
}

describe("parseAliceIntent", () => {
  it("распознаёт ping", () => {
    expect(parseAliceIntent(request("ping"))).toEqual({ kind: "ping" });
  });

  it("распознаёт пустой запрос", () => {
    expect(parseAliceIntent(request(""))).toEqual({ kind: "empty" });
  });

  it("распознаёт выход", () => {
    expect(parseAliceIntent(request("выход"))).toEqual({ kind: "exit" });
  });

  it("распознаёт статус", () => {
    expect(parseAliceIntent(request("какой тред"))).toEqual({ kind: "status" });
  });

  it("распознаёт повтор", () => {
    expect(parseAliceIntent(request("повтори"))).toEqual({ kind: "repeat" });
  });

  it("распознаёт стоп", () => {
    expect(parseAliceIntent(request("стоп"))).toEqual({ kind: "stop" });
  });

  it("обычную фразу отдаёт как message", () => {
    expect(parseAliceIntent(request("да, продолжай и сделай тесты"))).toEqual({
      kind: "message",
      text: "да, продолжай и сделай тесты",
    });
  });
});

describe("parseApprovalDecision", () => {
  it("да — разрешение один раз", () => {
    expect(parseApprovalDecision("Да!")).toBe("allow_once");
  });

  it("разрешаю на сессию", () => {
    expect(parseApprovalDecision("разрешаю на сессию")).toBe("allow_for_session");
  });

  it("отмена — отказ", () => {
    expect(parseApprovalDecision("отмена.")).toBe("deny");
  });

  it("произвольный текст — null", () => {
    expect(parseApprovalDecision("сделай тесты")).toBeNull();
  });
});

describe("matchQuestionOption", () => {
  const options = [
    { label: "Первый вариант" },
    { label: "Второй вариант" },
    { label: "Третий вариант" },
  ];

  it("выбирает по слову-номеру", () => {
    expect(matchQuestionOption("первый", options)).toBe("Первый вариант");
  });

  it("выбирает по цифре", () => {
    expect(matchQuestionOption("2", options)).toBe("Второй вариант");
  });

  it("выбирает по названию", () => {
    expect(matchQuestionOption("Третий вариант", options)).toBe("Третий вариант");
  });

  it("промах — null", () => {
    expect(matchQuestionOption("что-то другое", options)).toBeNull();
  });
});

describe("buildAliceResponse", () => {
  it("обрезает текст до 1024 символов", () => {
    const response = buildAliceResponse("я".repeat(2000));
    expect(response.response.text).toHaveLength(1024);
    expect(response.response.tts).toHaveLength(1024);
    expect(response.version).toBe("1.0");
  });

  it("ставит end_session по опции", () => {
    expect(buildAliceResponse("ок", { endSession: true }).response.end_session).toBe(
      true,
    );
    expect(buildAliceResponse("ок").response.end_session).toBe(false);
  });
});

describe("extractDialogUserId", () => {
  it("берёт user_id из session.user", () => {
    const payload = parse({
      session: { user: { user_id: " u-1 " }, user_id: "u-0" },
      request: {},
    });
    expect(extractDialogUserId(payload)).toBe("u-1");
  });

  it("падает обратно на session.user_id и пустую строку", () => {
    const payload = parse({ session: { user_id: "u-2" }, request: {} });
    expect(extractDialogUserId(payload)).toBe("u-2");
    expect(extractDialogUserId(parse({ session: {}, request: {} }))).toBe("");
  });
});
