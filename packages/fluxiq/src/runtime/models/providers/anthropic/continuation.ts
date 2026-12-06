// A judge that continues the decider's own cached conversation (t965; user, 2026-11-19: "make sure the judge is
// utilizing caching that is already in there for all the decisions ... use the exact same thing ... then just append
// on the new data like prompt for the judge").
//
// **Why.** Live run `run-mwodpw10-3d5748ab`: the attempt's judge read a 211k-token trail uncached at $0.87 a check
// (0091, 0092), while the decider had just sent nearly all of it, cached. A cached read is a tenth of the price on
// Haiku 5.5 and a twentieth on Sonnet and Opus 5.5.
//
// **What is sent.** The decider's latest request, byte for byte: the same model, top-level fields, system blocks and
// output format, and its whole user turn, every block of it, the cache marks where the decider put them. Then, in the
// same user turn, the judge's own message with every trail entry whose call the decider's evidence above already holds
// left out and said so; then a mid-conversation system message with the judge's instructions, which keeps the cached
// prefix (`{role: "system"}`, accepted on Haiku, Sonnet and Opus 5.5). A cache belongs to its model, so the judge runs on
// the model that served that decision (`../../../llm/role-routing/provider.ts`).
//
// **Everything the decider last saw, not only what is cached (t1065).** Up to t1065 the judge got the decider's blocks
// only up to the last cache mark, and the `core.current_view` tail after it -- every page and every recalled read the
// decider was looking at -- never reached it. Live run `run-mwy3btww-31d32e0d`: the c50 rows the decider recalled at 0128
// were only in 0129's block 18, after the mark at 17, and judge 0130, continuing 0129, said "its ratings are not shown
// here" and answered unknown. The blocks after the mark cost their uncached price once; the cache is read at the same
// marks as before, so nothing that was cached is lost.
//
// **Held means held whole (t1044).** The decider's evidence shows a call's page and read members as
// `{"core.view_reference": {callId, group}}`, whose whole value is only in the `core.current_view` tail
// (`../../../llm/decision-context/current-view.ts`). Live run `run-mwvgjb8c-5a1f2ae3` (0042): the judge was told all 15
// of the attempt's calls were "in its evidence above", while every one of their 29 view references resolved to nothing
// it was sent, so it saw none of the pages and only 3 of a read's 15 rows. A call is held above only where every
// reference in its entry resolves within what the judge is sent; otherwise its trail entry stays in the judge's message.
//
// **The decider's output format, not the judge's.** A paid probe (t965, two calls on `claude-haiku-5-5`): the same
// system and user blocks with the judge's own `output_config.format` read 0 cached tokens and wrote all 9,707 again,
// the system prompt's included, so the format is part of the cached prefix. The decider's format is the adapter's
// JSON-text transport (`./schema.ts`, `result_json`), whose instruction says to put the object the user message's
// outputSchema asks for into `result_json`: the judge's message carries its own outputSchema, and its answer is read
// from `result_json` against it as any JSON-text answer is.
//
// **A decider sent as tools (D12, t1038).** Its request has `tools` and `tool_choice` and no output format
// (`./decision-tools-wire.ts`), and the judge sends all three exactly so: the tools render first in the prefix, so a
// changed tool list misses everything, and a changed `tool_choice` or an added `output_config.format` misses the cached
// messages, which are nearly all of what the judge reads (the prompt-caching page, "What invalidates the cache"; the
// structured-outputs page: changing the format invalidates the conversation's cache). So the judge's answer cannot be a
// native grammar of its own here. It answers by calling the check's own answer tool, which every decider request sent
// as tools already offers (`./judge-answer-tool.ts`, t1065): its input is the verdict, read from that call alone and
// checked against the judge's own outputSchema as every answer is. Up to t1065 it was asked for plain text, and every
// continuing judge of `run-mwy3btww-31d32e0d` failed to be read (4 prose before the object, 3 calls of a decision tool).
// A reply that still is not that call is answered in this same conversation and the verdict asked for again there
// (`./judge-call-answered.ts`), never handed to a judge that sees less. A judge of its own (no decider held, or a decider
// in the JSON-text transport whose reply could not be read) still gets its native format.
//
// **The pages stay with a judge of its own (t1089).** Every judge's message carries the page views the result rests on,
// last (`resultSummary.pageViews`, `../../../result-verification/judge-evidence/page-views.ts`), whether or not it was
// marked as continuing: whether it really continues is decided in the adapter, after the request was built. So a judge
// sent on its own request after all -- no decider held for its attempt, a continuation past the window, a decider that
// offered no answer tool -- is sent the request it was built as, pages included, and a judge that continues has them left
// out of its message here: it reads the pages in the decider's conversation above, the current view's tail included
// (t1065), including when asked again in that conversation (`continues_the_decider_again`), so large page views are never
// duplicated past context cliffs.

import { AUTOMATION_STUDIO_ANTHROPIC_JUDGE_ANSWER_TOOL } from "./judge-answer-tool.ts";
import { automationStudioAnthropicToolAnswerNote } from "./tool-answer-note.ts";

type TextBlock = { type: "text"; text: string; cache_control?: { type: "ephemeral" } };
type Message = { role: "user" | "system"; content: string | TextBlock[] };

/** What the adapter keeps of a decider's latest request: everything but its messages, and its user turn's blocks, all of them. */
export type AutomationStudioAnthropicDeciderPrefix = {
  /** The request's top-level members in their order, `messages` kept in its place with no value. */
  wire: Record<string, unknown>;
  /** The user turn's blocks, every one, the cache marks where the decider put them (header, t1065). */
  blocks: TextBlock[];
  /** The ids of the calls whose evidence entries those blocks hold whole: every view reference in the entry resolves within the blocks. */
  callIds: string[];
  /** Set where the decider was sent as tools. Otherwise the judge answers in the decider's `result_json`. */
  afterTools?: true;
  /** Set where those tools hold the check's answer tool (`./judge-answer-tool.ts`): the judge then answers by calling it. */
  answerTool?: true;
};

/** Said to the judge before its instructions: what the conversation above is, and what it does now. Generic: no site or task. */
const JUDGE_TURN = "The conversation above is the attempt's own record of deciding, up to its latest decision: the request, every call it made and what each call answered. Its decisions are over. You are now the check of what it got: answer the question the judge's message below asks, by the judge's instructions here, and put the JSON object the judge's outputSchema asks for into result_json.";
/**
 * The same after a decider sent as tools: the judge answers by calling the check's answer tool (t1065).
 *
 * The cached system prompt above it says to decide by calling one of the decision tools, and the judge's own
 * instructions below say to return only the JSON object. So this says which holds now: the decisions are over, no
 * decision tool runs, and the object is the answer tool's input. Reasoning in text before the call is allowed: the model
 * writes it in this conversation anyway (all 7 continuing judges of `run-mwy3btww-31d32e0d` did), and only the call is
 * read.
 */
const JUDGE_TURN_AFTER_TOOLS = `The conversation above is the attempt's own record of deciding, up to its latest decision: the request, every call it made and what each call answered. Its decisions are over. The instruction at its start to decide by calling one of the decision tools held for those decisions and holds no longer: no decision tool runs now, the one that completes the attempt included. You are now the check of what it got: answer the question the judge's message below asks, by the judge's instructions here, by calling ${AUTOMATION_STUDIO_ANTHROPIC_JUDGE_ANSWER_TOOL.name} once, with the JSON object the judge's outputSchema asks for as its whole input. You may set out your reasoning first, in plain text; the answer is that call alone, and nothing else is read as it. Where the instructions below say to return only that object, beginning with {, that object is the call's input.`;

/** The prefix of a decider's request (`wire`, as it was sent), or none where it has no marked user blocks to share. */
export function automationStudioAnthropicDeciderPrefix(wire: Record<string, unknown>): AutomationStudioAnthropicDeciderPrefix | undefined {
  const messages = wire.messages as Message[] | undefined;
  const content = messages?.length === 1 && messages[0]!.role === "user" ? messages[0]!.content : undefined;
  if (!Array.isArray(content)) return undefined;
  if (!content.some((block) => block.cache_control !== undefined)) return undefined;
  // The whole user turn, not only up to the last mark: what follows it is what the decider last saw (header, t1065).
  const blocks = [...content];
  const entries = blocks.slice(1).flatMap((block) => {
    try {
      const entry = JSON.parse(block.text.replace(/^,/u, "")) as { callId?: unknown; toolId?: unknown; value?: unknown };
      return typeof entry.callId === "string" ? [entry as { callId: string; toolId?: unknown; value?: unknown }] : [];
    } catch (error) {
      if (error instanceof SyntaxError) return []; // The head block and any block that is no whole entry name no call.
      throw error;
    }
  });
  // The view groups the prefix itself holds whole, by the call and group a reference names (header, t1044).
  const resolved = new Set(entries.flatMap((entry) => entry.toolId === CURRENT_VIEW && isObject(entry.value) && Array.isArray(entry.value.groups)
    ? entry.value.groups.flatMap((group) => isObject(group) && typeof group.callId === "string" && typeof group.group === "string" ? [referenceKey(group.callId, group.group)] : [])
    : []));
  const callIds = entries.filter((entry) => viewReferences(entry.value).every((key) => resolved.has(key))).map((entry) => entry.callId);
  const tools = Array.isArray(wire.tools) ? wire.tools as unknown[] : undefined;
  const answerTool = tools?.some((tool) => isObject(tool) && tool.name === AUTOMATION_STUDIO_ANTHROPIC_JUDGE_ANSWER_TOOL.name) === true;
  return { wire: { ...wire, messages: undefined }, blocks, callIds, ...(tools ? { afterTools: true as const } : {}), ...(answerTool ? { answerTool: true as const } : {}) };
}

/** The decider's tail entry holding each view group's latest whole value (`../../../llm/decision-context/current-view.ts`). */
const CURRENT_VIEW = "core.current_view";
/** The member that stands in for a view held elsewhere, `{"core.view_reference": {callId, group}}`. */
const VIEW_REFERENCE = "core.view_reference";

/** Every view reference in `value`, by its call and group; one that names neither counts as unresolvable. */
function viewReferences(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(viewReferences);
  if (!isObject(value)) return [];
  if (Object.hasOwn(value, VIEW_REFERENCE)) {
    const reference = value[VIEW_REFERENCE];
    return [isObject(reference) && typeof reference.callId === "string" && typeof reference.group === "string" ? referenceKey(reference.callId, reference.group) : "\u0000unnamed"];
  }
  return Object.values(value).flatMap(viewReferences);
}

function referenceKey(callId: string, group: string): string {
  return `${callId}\u0000${group}`;
}

/**
 * The judge's request as a continuation of `prefix`: its user message (`judgeUser`, the judge's JSON projection) with
 * the trail entries `prefix` already holds left out, after the decider's blocks; then its instructions (`judgeSystem`)
 * as a system message, every other member of the decider's request in its place.
 *
 * **Only this attempt's decider.** Which decider is the judge's own is its caller's to say -- the adapter holds a
 * decider's prefix under its attempt's key and gives it only to a judge of the same attempt (`../../../llm/anthropic/provider.ts`).
 * It is not read from the evidence: a decider's evidence also holds Core's own entries (where the page's state routed
 * the run, notes to the attempt, described nodes, a forward run), which are this attempt's history and no call of its
 * trail (run-mwohvt8n-a57cad8a, 0021/0022: five route-state entries, and every judge of the run fell back).
 *
 * `pages`: keep the judge's page views (`resultSummary.pageViews`) in its message; they are left out otherwise (header).
 */
export function automationStudioAnthropicJudgeContinuation(prefix: AutomationStudioAnthropicDeciderPrefix, judgeSystem: string, judgeUser: string, options: { pages?: boolean; again?: boolean; keepAutoToolChoice?: boolean } = {}): Record<string, unknown> {
  const payload = JSON.parse(judgeUser) as {
    context?: {
      resultSummary?: {
        trail?: { entries?: TrailEntry[]; [key: string]: unknown };
        pageViews?: unknown;
        startView?: unknown;
        endView?: unknown;
        witnesses?: unknown;
        citationsNotMatched?: unknown;
        askedMissingNotVerified?: unknown;
        unreadableReply?: unknown;
      };
    };
  };
  const summary = payload.context?.resultSummary;
  // The view captures a judge on its own request is sent, left out where it continues the decider (header, t1089).
  if (options.pages !== true && summary !== undefined) {
    delete summary.pageViews;
    deduplicateStateAgainstPrefix(summary, prefix.blocks);
  }
  if (prefix.answerTool === true && summary !== undefined && typeof summary.unreadableReply === "string") {
    summary.unreadableReply = automationStudioAnthropicToolAnswerNote(summary.unreadableReply);
  }
  const trail = summary?.trail;
  if (trail && Array.isArray(trail.entries)) {
    const held = new Set(prefix.callIds);
    const shown = trail.entries.filter((entry) => typeof entry.callId !== "string" || !held.has(entry.callId));
    if (shown.length < trail.entries.length) trail.shownAbove = `${trail.entries.length - shown.length} of the attempt's calls are in its evidence above, each by the callId this trail gives, and are not repeated here.`;
    trail.entries = withLeftOutValuesRestored(trail.entries, shown);
  }
  // Keep retry feedback out of the cached judgeBlock so repeated citation/schema checks reuse block[N] verbatim.
  const retryFeedback = extractRetryFeedback(summary);
  const judgeBlock: TextBlock = {
    type: "text",
    text: `\n\n${JSON.stringify(payload)}`,
    ...(countMarks(prefix) < 4 ? { cache_control: { type: "ephemeral" } } : {})
  };
  const feedbackBlock: TextBlock | undefined = retryFeedback
    ? { type: "text", text: `\n\n${JSON.stringify({ retryFeedback })}` }
    : undefined;
  const messages: Message[] = [
    { role: "user", content: feedbackBlock ? [...prefix.blocks, judgeBlock, feedbackBlock] : [...prefix.blocks, judgeBlock] },
    { role: "system", content: `${prefix.afterTools ? JUDGE_TURN_AFTER_TOOLS : JUDGE_TURN}\n\n${judgeSystem}` }
  ];
  const answer = AUTOMATION_STUDIO_ANTHROPIC_JUDGE_ANSWER_TOOL.name;
  const disabledThinking = isObject(prefix.wire.thinking) && prefix.wire.thinking.type === "disabled";
  const tools = Array.isArray(prefix.wire.tools) ? prefix.wire.tools : undefined;
  const hasAnswerTool = tools?.some((tool) => isObject(tool) && tool.name === answer) === true;
  const toolChoice = prefix.answerTool === true && disabledThinking && hasAnswerTool
    ? options.keepAutoToolChoice === true
      ? { type: "auto", disable_parallel_tool_use: true }
      : { type: "tool", name: answer, disable_parallel_tool_use: true }
    : undefined;
  return { ...prefix.wire, ...(toolChoice ? { tool_choice: toolChoice } : {}), messages };
}

function extractRetryFeedback(
  summary: { citationsNotMatched?: unknown; askedMissingNotVerified?: unknown; unreadableReply?: unknown } | undefined
): Record<string, unknown> | undefined {
  if (!summary) return undefined;
  const feedback: Record<string, unknown> = {};
  for (const key of ["citationsNotMatched", "askedMissingNotVerified", "unreadableReply"] as const) {
    if (summary[key] === undefined) continue;
    feedback[key] = summary[key];
    delete summary[key];
  }
  return Object.keys(feedback).length > 0 ? feedback : undefined;
}

type TrailEntry = { callId?: unknown; n?: unknown; found?: unknown };

/**
 * `shown` with every `{ sameAs }` that names an entry left out of it given that entry's value back (t978). The trail shows
 * a repeated page view once and refers to its first holder (`../../../result-verification/run-trail/repeats.ts`); a holder
 * left out because the decider's evidence above holds its call is not there with its page views (the decider carries a
 * compact current view, not the trail's: run-mwoxglkg-e37fd49b held none of 31), so the first entry that refers to it
 * carries the value whole and later references name that entry instead. Nothing the judge is shown is lost.
 */
function withLeftOutValuesRestored(all: readonly TrailEntry[], shown: TrailEntry[]): TrailEntry[] {
  const kept = new Set(shown);
  const leftOut = new Map<string, Record<string, unknown>>();
  for (const entry of all) {
    if (kept.has(entry) || !isObject(entry.found)) continue;
    if (typeof entry.callId === "string") leftOut.set(entry.callId, entry.found);
    if (typeof entry.n === "number") leftOut.set(`n:${entry.n}`, entry.found);
  }
  if (leftOut.size === 0) return shown;
  const movedTo = new Map<string, string>();
  return shown.map((entry) => {
    if (!isObject(entry.found)) return entry;
    const holder = typeof entry.callId === "string" ? entry.callId : `n:${String(entry.n)}`;
    const restored = restoreObject(entry.found, [], leftOut, holder, movedTo);
    return restored.changed ? { ...entry, found: restored.value } : entry;
  });
}

function restoreObject(
  object: Record<string, unknown>,
  path: readonly string[],
  leftOut: Map<string, Record<string, unknown>>,
  holder: string,
  movedTo: Map<string, string>
): { value: Record<string, unknown>; changed: boolean } {
  let changed = false;
  const restored: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(object)) {
    const memberPath = [...path, name];
    const target = isObject(value) && Object.keys(value).length === 1 && typeof value.sameAs === "string" ? value.sameAs : undefined;
    const original = target === undefined ? undefined : lookupAtPath(leftOut.get(target), memberPath);
    if (target !== undefined && original !== undefined) {
      const key = `${memberPath.join(".")}\u0000${target}`;
      const moved = movedTo.get(key);
      if (moved === undefined) movedTo.set(key, holder);
      restored[name] = moved === undefined ? original : { sameAs: moved };
      changed = true;
      continue;
    }
    if (isObject(value)) {
      const nested = restoreObject(value, memberPath, leftOut, holder, movedTo);
      restored[name] = nested.value;
      if (nested.changed) changed = true;
    } else {
      restored[name] = value;
    }
  }
  return { value: changed ? restored : object, changed };
}

function lookupAtPath(root: Record<string, unknown> | undefined, path: readonly string[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (!isObject(current) || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function countMarks(prefix: AutomationStudioAnthropicDeciderPrefix): number {
  let total = 0;
  for (const field of [prefix.wire.tools, prefix.wire.system]) {
    if (!Array.isArray(field)) continue;
    for (const item of field) if (isObject(item) && item.cache_control !== undefined) total += 1;
  }
  for (const block of prefix.blocks) if (block.cache_control !== undefined) total += 1;
  return total;
}

const NODE_LINE_ID = /^( *)\[n[a-z2-7]{4,52}\] ?/gmu;
const COVERED_BY_NODE = /\bcoveredBy \[n[a-z2-7]{4,52}\]/gu;
const COLLAPSED_SUMMARY_LINE = /^\[run-[a-z0-9-]+\]\s+\d+\s+of\s+\d+\s+similar\b/u;

type PrefixViewText = { normalized: string; lineSet: Set<string> };

function normalizeViewText(text: string): string {
  return text.replace(NODE_LINE_ID, "$1").replace(COVERED_BY_NODE, "covered").trim();
}

function viewLinesOf(normalized: string): string[] {
  return normalized.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line.length > 0 && !COLLAPSED_SUMMARY_LINE.test(line));
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    if (value.includes("\n")) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return;
  }
  if (isObject(value)) {
    if (typeof value.view === "string") out.push(value.view);
    for (const [key, item] of Object.entries(value)) {
      if (key !== "view") collectStrings(item, out);
    }
  }
}

function prefixViewTexts(blocks: readonly TextBlock[]): PrefixViewText[] {
  const texts: string[] = [];
  for (const block of blocks.slice(1)) {
    try {
      const entry = JSON.parse(block.text.replace(/^,/u, "")) as { toolId?: unknown; value?: unknown };
      if (entry.toolId === CURRENT_VIEW && isObject(entry.value) && Array.isArray(entry.value.groups)) {
        for (const group of entry.value.groups) {
          if (isObject(group)) collectStrings(group.value, texts);
        }
      } else {
        collectStrings(entry.value, texts);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return texts.map((text) => {
    const normalized = normalizeViewText(text);
    return { normalized, lineSet: new Set(viewLinesOf(normalized)) };
  });
}

function matchPrefixView(raw: string, views: readonly PrefixViewText[]): unknown {
  const normalized = normalizeViewText(raw);
  const targetLines = viewLinesOf(normalized);
  if (targetLines.length === 0 && normalized.length === 0) return undefined;
  let bestMatched = 0;
  let bestExtra: string[] | undefined;
  for (const candidate of views) {
    if (candidate.normalized === normalized) return { sameAs: CURRENT_VIEW };
    const extra = raw.split(/\r?\n/u).filter((line) => {
      const clean = normalizeViewText(line);
      return clean.length > 0 && !COLLAPSED_SUMMARY_LINE.test(clean) && !candidate.lineSet.has(clean);
    });
    const matched = targetLines.length - extra.length;
    if (extra.length === 0 && matched > 0) return { sameAs: CURRENT_VIEW };
    if (matched > extra.length && matched > bestMatched) {
      bestMatched = matched;
      bestExtra = extra;
    }
  }
  if (bestExtra !== undefined) return { sameAs: CURRENT_VIEW, additionalLines: bestExtra };
  return undefined;
}

function collapseViewSlot(slot: unknown, views: readonly PrefixViewText[]): boolean {
  if (!isObject(slot)) return false;
  if (typeof slot.view === "string") {
    const replacement = matchPrefixView(slot.view, views);
    if (replacement !== undefined) {
      slot.view = replacement;
      return true;
    }
  }
  if (isObject(slot.evidence)) {
    if (typeof slot.evidence.view === "string") {
      const replacement = matchPrefixView(slot.evidence.view, views);
      if (replacement !== undefined) {
        slot.evidence.view = replacement;
        return true;
      }
    }
    return false;
  }
  if (typeof slot.evidence === "string") {
    const replacement = matchPrefixView(slot.evidence, views);
    if (replacement !== undefined) {
      slot.evidence = replacement;
      return true;
    }
  }
  if (isObject(slot.view)) return collapseViewSlot(slot.view, views);
  return false;
}

function slotEvidenceSnapshot(slot: unknown): string | undefined {
  if (!isObject(slot)) return undefined;
  const inner = isObject(slot.view) ? slot.view : slot;
  return inner.evidence !== undefined ? JSON.stringify(inner.evidence) : undefined;
}

function deduplicateStateAgainstPrefix(
  summary: { startView?: unknown; endView?: unknown; witnesses?: unknown },
  blocks: readonly TextBlock[]
): void {
  const views = prefixViewTexts(blocks);
  const rawEndSnapshot = slotEvidenceSnapshot(summary.endView);
  const rawWitnesses = isObject(summary.witnesses) ? summary.witnesses : undefined;
  const rawAfterSnapshot = rawWitnesses ? slotEvidenceSnapshot(rawWitnesses.after) : undefined;
  if (views.length > 0) {
    collapseViewSlot(summary.endView, views);
    collapseViewSlot(summary.startView, views);
    if (rawWitnesses) {
      collapseViewSlot(rawWitnesses.before, views);
      collapseViewSlot(rawWitnesses.after, views);
    }
  }
  if (rawWitnesses && isObject(rawWitnesses.after) && rawEndSnapshot !== undefined && rawEndSnapshot === rawAfterSnapshot) {
    const target = isObject(rawWitnesses.after.view) ? rawWitnesses.after.view : rawWitnesses.after;
    if (isObject(target) && Object.hasOwn(target, "evidence")) target.evidence = { sameAs: "endView" };
  }
}
