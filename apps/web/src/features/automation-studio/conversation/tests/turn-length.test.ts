import { describe, expect, it } from "vitest";
import { CONVERSATION_TEXT_MAX, parseConversationAsk, parseConversationTurn } from "../thread";

const turn = (text: string) => ({ turnId: "turn.1", conversationId: "conversation.1", author: "person", createdAt: 1_790_000_000_000, text });

describe("what Core stores of a turn reaches the thread", () => {
  it("t1131 finding 16: a turn as long as Core accepts is read whole, not refused", () => {
    const text = "a".repeat(CONVERSATION_TEXT_MAX);
    expect(CONVERSATION_TEXT_MAX).toBeGreaterThanOrEqual(16_000);
    expect(parseConversationTurn(turn(text))?.text).toBe(text);
  });

  it("t1131 finding 16: a choice with as many options as Core allows is read whole", () => {
    const options = Array.from({ length: 20 }, (_, index) => ({ id: `option.${index}`, label: `Option ${index}`.repeat(40) }));
    const ask = parseConversationAsk({ askId: "ask.1", kind: "choice", status: "pending", parks: true, options });
    expect(ask?.options).toHaveLength(20);
  });
});
