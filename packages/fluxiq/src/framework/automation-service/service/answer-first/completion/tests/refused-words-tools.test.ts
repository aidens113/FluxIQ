import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID } from "../../../../../../runtime/llm/loop-decision/index.ts";
import { AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID } from "../../../../../../runtime/llm/node-tools/index.ts";
import { AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS as WORDS } from "../refused-words.ts";

// A refusal names a `core.*` tool only where the model can call it: one that was retired must leave these words, or the model
// is sent to a tool it is never given. The ids come from the tools themselves.
const OFFERED: readonly string[] = [AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID, AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID];

const SAID: Readonly<Record<keyof typeof WORDS, readonly string[]>> = {
  judged: [WORDS.judged("No."), WORDS.judged("No.", true, "a, b")],
  notAskedTable: [WORDS.notAskedTable(["a"], ["b"], "a, b")],
  rowsNotRead: [WORDS.rowsNotRead(undefined), WORDS.rowsNotRead("List it.")],
  sameEvidence: [WORDS.sameEvidence("no", "No."), WORDS.sameEvidence("unsure", "Cannot say.", true, "a, b")],
  sentAgain: [WORDS.sentAgain],
  sentAgainUnjudged: [WORDS.sentAgainUnjudged],
  freshRound: [WORDS.freshRound(false), WORDS.freshRound(true)]
};

describe("the words a refused completion is told", () => {
  it.each(Object.entries(SAID))("%s names no tool the model is not offered", (_name, sentences) => {
    for (const words of sentences) {
      const named = [...words.matchAll(/\bcore\.[a-z_]+/gu)].map(([id]) => id);
      expect(named.filter((id) => !OFFERED.includes(id))).toEqual([]);
    }
  });
});
