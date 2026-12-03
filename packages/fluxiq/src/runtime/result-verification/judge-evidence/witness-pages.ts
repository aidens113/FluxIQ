// The page each witness reading held, kept in memory beside the semantic finding the attempt's journal makes of it, so
// a judge asked on its own request is shown the page as it stood just before the first lasting act (t1130).
//
// **Why.** An attempt writes every call to its semantic journal (`../run-trail/checkpoint/make.ts`), and the witnesses
// with it: the domain's projected state, never a page, because the journal is saved for a restart and a saved finding
// never holds a raw capture. The completion check is handed the witnesses through that journal
// (`framework/automation-service/service/answer-first/trail/held.ts`), so its before side is the journal's finding, held as
// `{ judgeEvidence }`. The page read just before the act stayed in memory, and nothing led from the finding back to it:
// the web FluxNode lane's judge (t1125) was shown `endView` and trail pages and never `witnesses.before`, though the rule
// is that a judged run is judged against the state recorded just before it (user, 2026-10-27).
//
// **What.** Where a finding is made from a reading that holds a page (`./page-of.ts`), the page is kept beside the
// finding. Each copy made of the finding (the next checkpoint's, the journal's wrapper, the request's JSON form) is given
// it in turn, as the original adapter input is (`./retry.ts`). `./page-views.ts` reads it where the witness holds no page
// of its own. In memory only, on purpose: a Core that restarted reads the journal back with no page, and the judge is then
// shown none for that side, never one made up or read later.
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationStudioLlmPageView } from "../../llm/view-channel/index.ts";
import { automationStudioJudgePageOf } from "./page-of.ts";

export class AutomationStudioJudgeWitnessPages {
  private static readonly pages = new WeakMap<object, AutomationStudioLlmPageView>();

  /** Keep beside `to` the page `from` holds: its own, or the one kept beside it or the finding it wraps; nothing where it holds none. */
  static hold(from: object, to: object): void {
    const page = this.of(from as JsonObject) ?? automationStudioJudgePageOf(from as JsonObject);
    if (page !== undefined) this.pages.set(to, page);
  }

  /** Give `to`, a copy of `from`, the page kept beside `from` itself, where one is. */
  static carry(from: object, to: object): void {
    const page = this.pages.get(from);
    if (page !== undefined) this.pages.set(to, page);
  }

  /** The page kept beside `value`, or beside the finding it wraps (`{ judgeEvidence }`); undefined where none is. */
  static of(value: JsonValue | undefined): AutomationStudioLlmPageView | undefined {
    const held = object(value);
    if (held === undefined) return undefined;
    const wrapped = object(held.judgeEvidence);
    return this.pages.get(held) ?? (wrapped === undefined ? undefined : this.pages.get(wrapped));
  }
}

function object(value: JsonValue | undefined): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
