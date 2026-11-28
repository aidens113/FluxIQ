import { describe, expect, it } from "vitest";
import { panelAssistantStepText } from "../step-words.ts";

describe("assistant generated step punctuation", () => {
  it("joins its own wording with plain punctuation and preserves supplied content", () => {
    const input = { title: "Checking the request", why: "the supplied title is A — B", outcome: "It was not done." };
    expect(panelAssistantStepText(input)).toBe("**Checking the request**: the supplied title is A — B. It was not done.");
    expect(input.why).toBe("the supplied title is A — B");
  });
});
