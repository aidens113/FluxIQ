import type { JsonObject } from "../../../../../core/index.ts";
import { environmentDataFacts } from "./data-facts.ts";

/** The members of an answer that are a view or the rows of one read, which a judge is given elsewhere and whole. */
const SHOWN_ELSEWHERE: ReadonlySet<string> = new Set(["view", "settled", "readRows"]);

/**
 * What one answer of the environment's evidence runtime says besides its view
 * and its rows: every other member as it was answered, since Core wrote and
 * screened each for a model to read, with its data as facts
 * (`environmentDataFacts`). `viewOmitted` says the answer carried a view.
 */
export function environmentCallFacts(answer: JsonObject): JsonObject {
  const facts: JsonObject = {};
  for (const [name, value] of Object.entries(answer)) {
    if (SHOWN_ELSEWHERE.has(name) || value === undefined) continue;
    facts[name] = name === "data" ? environmentDataFacts(value) : value;
  }
  if (typeof answer.view === "string") facts.viewOmitted = true;
  return facts;
}
