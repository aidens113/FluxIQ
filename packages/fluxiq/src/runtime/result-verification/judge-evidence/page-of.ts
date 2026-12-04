// The page a judge's view or trail entry holds, found by its shape alone, for `./page-views.ts` and `./trail-pages.ts`:
// - a page key and keyed lines (`../../llm/view-channel/view-of.ts`), whatever member the domain puts it under; or
// - an environment's view, which Core renders as one text (`framework/environments/evidence/`): the text member `view`,
//   alone or beside Core's own `settled`, whether the client was done changing. A `view` beside anything that is not
//   Core's (a row's column of that name) is not one.
// A keyed page anywhere in the value is taken before a text one. Core never reads a line's text here.
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { automationStudioLlmPageViewOf, type AutomationStudioLlmPageView } from "../../llm/view-channel/index.ts";

/** How deep a value's members are searched for its page: a view, its wrapper (`view`), and a reading held inside a note. */
const MOST_DEPTH = 3;

/** The shallowest page `value` holds among its members, or undefined where it holds none. */
export function automationStudioJudgePageOf(value: JsonValue | undefined): AutomationStudioLlmPageView | undefined {
  return shallowest(value, automationStudioLlmPageViewOf) ?? shallowest(value, textPage);
}

function shallowest(value: JsonValue | undefined, read: (each: JsonValue) => AutomationStudioLlmPageView | undefined): AutomationStudioLlmPageView | undefined {
  let level: JsonValue[] = value === undefined ? [] : [value];
  for (let depth = 0; depth <= MOST_DEPTH && level.length; depth += 1) {
    const next: JsonValue[] = [];
    for (const each of level) {
      const page = read(each);
      if (page !== undefined) return page;
      const held = object(each);
      if (held) next.push(...Object.values(held).filter((member) => object(member) !== undefined));
    }
    level = next;
  }
  return undefined;
}

/** An environment's view as a page (header): its lines, keyed by their place. */
function textPage(value: JsonValue): AutomationStudioLlmPageView | undefined {
  const held = object(value);
  if (held === undefined || typeof held.view !== "string" || !held.view.trim()) return undefined;
  if (typeof held.settled !== "boolean" && Object.keys(held).length !== 1) return undefined;
  return { key: "", lines: held.view.split("\n").map((text, at) => ({ key: String(at), text })) };
}

function object(value: JsonValue | undefined): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
