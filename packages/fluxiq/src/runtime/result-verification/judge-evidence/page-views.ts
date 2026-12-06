// The page views a judge asked on its own request is shown: the pages the result rests on, as the page text the model
// read (t1067, t1084).
//
// **Why.** The judge's projection (`./summary.ts`) shows each view and each trail entry as the domain's semantic state,
// with the page itself deliberately left out (`captureOmitted`): a stored finding never holds a raw capture, and the
// deciding digest compares completions by what the judge is shown (t1036), which a page read afresh would make differ by
// a scroll line. A judge that continues the decider's conversation reads the pages there. A judge asked on its own
// request has nothing in their place unless it is given them here: `run-mwy3btww-31d32e0d`'s seven standalone re-asks saw
// no page at all (t1067), and `run-mwz29d50-c3a32a9c`'s replay judges, which continue no decider because a replay makes
// no decision, could not see the rating and pickup line the item was chosen by, answered unknown, and a Flow that had
// worked was repaired (t1084).
//
// **What, in order.** Each page as the text the model would read whole: its lines' texts joined by "\n".
// 1. The end view (`endView`), and the after witness where it is another page.
// 2. The before view (`witnesses.before`), where a lasting act ran. An attempt hands its witnesses through its semantic
//    journal, which holds no page, so a witness's page may be the one kept in memory beside it (`./witness-pages.ts`, t1130).
// 3. The page each lasting act was pressed on, this attempt's acts then carried acts, newest first, where the trail holds
//    it, and then the page each step landed on, newest first (`./trail-pages.ts`). Each is named `trail.<n>`, the trail
//    entry that holds it.
// A page whose text an earlier one already showed, or the summary itself already states whole (an environment's state is
// its view, `stated`), is not shown again. Core never reads a line's text: texts are compared for equality and measured by
// length, apart from the node id Core itself prints first on a line of an environment's view, which a view taken by Core's
// own look has none of.
//
// **Within the model-view allowance.** Page data in one request stays within the one model-view allowance
// (`../../model-presentation/view-allowance.ts`, estimated tokens as UTF-8 bytes / 3; user, 2026-11-28: "we can cap it by
// tokens before collapsing a list"). The views share it in the order above, each whole while it fits; a view that does
// not fit what is left shows the lines that do, whole and in page order, and says how many lines it left out. Nothing
// is cut silently.
//
// **Beside the summary, never in it.** The views are kept beside the judge's summary (`keep`, `of`), so the deciding
// digest and a continuing judge's first request are as they were. Every judge asked on its own request carries them,
// put last by `shown`: the Flow-less judge that continues no decider (`../flow-less/judge.ts`), the Flow judge, which never
// does (`../verify.ts`), and any ask after an unreadable reply (`../unreadable-asks/note.ts`).
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { automationStudioWithoutLocators } from "../../llm/index.ts";
import type { AutomationStudioLlmPageView } from "../../llm/view-channel/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens } from "../../model-presentation/index.ts";
import type { AutomationStudioResultTrailShownStep } from "../contracts/index.ts";
import { automationStudioResultEvidenceScreen } from "../result-evidence/index.ts";
import { automationStudioJudgePageOf } from "./page-of.ts";
import { automationStudioJudgeTrailPages } from "./trail-pages.ts";
import { AutomationStudioJudgeWitnessPages } from "./witness-pages.ts";

/** The node id Core prints first on a line of an environment's view (`runtime/environment-nodes/view/line-text.ts`). */
const LINE_NODE_ID = /^( *)\[n[a-z2-7]{4,52}\] ?/u;
const COVERED_BY_NODE = /\bcoveredBy \[n[a-z2-7]{4,52}\]/gu;

/** What the views are told under: Core's words, generic. */
const NOTE = "The page text of each view named here, as the model working on the target read it: one line per element, in page order. endView is the page the work ended on; witnesses.before the page before its first lasting act; trail.<n> the page trail entry n answered with: the page a lasting act was pressed on, or a page a step landed on. It is evidence, as the rows and the trail are. Where a view says linesNotShown, that many of its lines did not fit this request's page budget and are not shown.";
const OVERLAP_NOTE = "Where an entry carries sameAs, lines already shown in that named view are omitted and text lists only the remaining lines.";

export class AutomationStudioJudgePageViews {
  private static readonly kept = new WeakMap<object, JsonObject>();

  /**
   * The page views of `views` (the summary's `endView`, `witnesses` and the trail's entries, as held), within the page
   * allowance and screened as every value the judge is sent is (header); `undefined` where none holds a page. `before`: a
   * lasting act ran, so the before view is one the judge needs. `stated` is what the summary itself says of the views.
   */
  static read(views: { endView?: JsonValue | undefined; witnesses?: JsonValue | undefined; trail?: readonly AutomationStudioResultTrailShownStep[] | undefined; stated?: readonly (JsonValue | undefined)[] | undefined }, before: boolean, deniedKeys: readonly string[], allowanceTokens: number = MODEL_VIEW_ALLOWANCE_TOKENS): JsonObject | undefined {
    const witnesses = object(views.witnesses);
    const named: [string, AutomationStudioLlmPageView | undefined][] = [
      ["endView", automationStudioJudgePageOf(views.endView)],
      ["witnesses.after", witnessPage(witnesses?.after)],
      ...(before ? [["witnesses.before", witnessPage(witnesses?.before)] as [string, AutomationStudioLlmPageView | undefined]] : []),
      ...automationStudioJudgeTrailPages(views.trail).map((each) => [each.name, each.page] as [string, AutomationStudioLlmPageView])
    ];
    let left = allowanceTokens;
    const shown: JsonObject = {};
    const emitted: Array<{ name: string; lines: ReadonlySet<string> }> = [];
    const texts = new Set<string>((views.stated ?? []).flatMap((value) => {
      const page = automationStudioJudgePageOf(value);
      return page === undefined ? [] : [comparedText(page)];
    }));
    for (const [name, page] of named) {
      if (page === undefined) continue;
      const lines = page.lines.map((line) => line.text);
      const compared = comparedText(page);
      if (texts.has(compared)) continue;
      texts.add(compared);
      const normalized = lines.map(normalizedLine);
      const best = bestOverlap(emitted, normalized);
      if (best !== undefined) {
        const delta = lines.filter((_, at) => normalized[at] !== "" && !best.lines.has(normalized[at]!));
        if (delta.length === 0) continue;
        if (delta.length < lines.length * 0.7) {
          const fit = fitting(delta, left);
          left -= fit.size;
          shown[name] = { sameAs: best.name, text: delta.slice(0, fit.lines).join("\n"), ...(fit.lines < delta.length ? { linesNotShown: delta.length - fit.lines } : {}) };
          continue;
        }
      }
      const fit = fitting(lines, left);
      left -= fit.size;
      shown[name] = { text: lines.slice(0, fit.lines).join("\n"), ...(fit.lines < lines.length ? { linesNotShown: lines.length - fit.lines } : {}) };
      emitted.push({ name, lines: new Set(normalized.filter(Boolean)) });
    }
    if (!Object.keys(shown).length) return undefined;
    const screened = automationStudioResultEvidenceScreen({ note: [NOTE, OVERLAP_NOTE].join(" "), ...shown }, deniedKeys);
    return screened.withheld ? { ...screened.value, withheld: true } : screened.value;
  }

  /** Keep `views` beside `summary`, and beside its trail, which a copy of the summary (a re-ask's notice) still holds. */
  static keep(summary: object, views: JsonObject | undefined): void {
    if (views === undefined) return;
    this.kept.set(summary, views);
    const trail = trailOf(summary);
    if (trail !== undefined) this.kept.set(trail, views);
  }

  /** The page views kept beside `summary`, or beside the trail a copy of it holds. */
  static of(summary: object): JsonObject | undefined {
    const trail = trailOf(summary);
    return this.kept.get(summary) ?? (trail === undefined ? undefined : this.kept.get(trail));
  }

  /**
   * `summary` as a judge on its own request is sent it: `views` last, as `pageViews`, in place of any it held, and kept
   * beside the copy (header). `summary` itself where there are none.
   */
  static shown<TSummary extends object>(summary: TSummary, views: JsonObject | undefined): TSummary {
    if (views === undefined) return summary;
    const { pageViews: _earlier, ...rest } = summary as TSummary & { pageViews?: unknown };
    const sent = { ...rest, pageViews: views } as unknown as TSummary;
    this.keep(sent, views);
    return sent;
  }
}

/** A page's line normalized so node ids, coveredBy ids, and withheld locators compare identically. */
function normalizedLine(text: string): string {
  return automationStudioWithoutLocators(text.replace(LINE_NODE_ID, "$1").replace(COVERED_BY_NODE, "coveredBy [n]").trimEnd());
}

/** A page's text as one is told from another by (header). */
function comparedText(page: AutomationStudioLlmPageView): string {
  return page.lines.map((line) => normalizedLine(line.text)).join("\n");
}

function bestOverlap(emitted: readonly { name: string; lines: ReadonlySet<string> }[], normalized: readonly string[]) {
  const nonEmpty = normalized.filter(Boolean);
  if (nonEmpty.length < 8) return undefined;
  let winner: { name: string; lines: ReadonlySet<string>; shared: number } | undefined;
  for (const prior of emitted) {
    let shared = 0;
    for (const line of nonEmpty) if (prior.lines.has(line)) shared += 1;
    if (shared >= 8 && shared >= nonEmpty.length * 0.5 && (winner === undefined || shared > winner.shared)) {
      winner = { ...prior, shared };
    }
  }
  return winner;
}

/** How many of `lines` fit `left` estimated tokens whole, in order, and their estimated size joined by "\n". */
function fitting(lines: readonly string[], left: number): { lines: number; size: number } {
  let fit = 0;
  let size = 0;
  for (const line of lines) {
    const added = modelViewTokens(fit ? `\n${line}` : line);
    if (size + added > left) break;
    size += added;
    fit += 1;
  }
  return { lines: fit, size };
}

/**
 * The page a witness holds: its own, or, where the attempt's journal holds it as a semantic finding with no page, the one
 * kept in memory beside that finding (`./witness-pages.ts`).
 */
function witnessPage(value: JsonValue | undefined): AutomationStudioLlmPageView | undefined {
  return automationStudioJudgePageOf(value) ?? AutomationStudioJudgeWitnessPages.of(value);
}

function trailOf(summary: object): object | undefined {
  const trail = (summary as { trail?: unknown }).trail;
  return typeof trail === "object" && trail !== null ? trail : undefined;
}

function object(value: JsonValue | undefined): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
