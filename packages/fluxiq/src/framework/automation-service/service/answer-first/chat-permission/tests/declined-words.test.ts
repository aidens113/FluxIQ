// What a run says when the person refused what the task needs (t1144, WF-9): plain words, one phrase per kind of act.
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstDeclinedWords } from "../declined-words.ts";

describe("the words for a refusal", () => {
  it("says, in the person's own words, what they did not allow", () => {
    expect(automationStudioAnswerFirstDeclinedWords(["delete"])).toBe("You did not allow FluxIQ to delete or remove something, so it did not do that.");
    expect(automationStudioAnswerFirstDeclinedWords(["move_money", "delete", "delete"])).toBe("You did not allow FluxIQ to spend, refund or move money and delete or remove something, so it did not do that.");
  });

  it("says nothing where nothing was refused, and ignores what is not an act class", () => {
    expect(automationStudioAnswerFirstDeclinedWords([])).toBeUndefined();
    expect(automationStudioAnswerFirstDeclinedWords(["not_a_class"])).toBeUndefined();
  });
});
