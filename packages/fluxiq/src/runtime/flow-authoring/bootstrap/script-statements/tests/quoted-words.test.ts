import { describe, expect, it } from "vitest";
import { modelViewTokens, MODEL_VIEW_ALLOWANCE_TOKENS } from "../../../../model-presentation/index.ts";
import { scriptStatementQuoted } from "../quoted-words.ts";

describe("the words a script refusal quotes back", () => {
  it("t1131 finding 16: quotes words whole, however many characters, while they fit the model-view allowance", () => {
    const written = "a value the model wrote that runs well past forty or sixty characters of its own words, all of it kept";
    expect(scriptStatementQuoted(written)).toBe(JSON.stringify(written));
  });

  it("t1131 finding 16: past the allowance it keeps a leading part and says that more was left out", () => {
    const quoted = scriptStatementQuoted("words ".repeat(120_000));
    expect(quoted).toContain("more tokens of this text are left out");
    expect(modelViewTokens(quoted)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS + 100);
  });
});
