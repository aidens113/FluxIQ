import type { ConditionClause, FactAtom, FactTerm, GoalFilterExpr, GoalSpec } from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentNodeAttributeValue, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

const DEFAULT_MIN_NODES_TO_PRUNE = 400;
const DEFAULT_DESCENDANT_HOPS = 2;
const WIDENED_DESCENDANT_HOPS = 4;
const DEFAULT_SIBLING_CONTEXT = 1;
const DEFAULT_CONTAINER_SLICE_THRESHOLD = 24;
const DEFAULT_CONTAINER_PREFIX_ITEMS = 5;
const DEFAULT_CONTAINER_SUFFIX_ITEMS = 3;
const WIDENED_CONTAINER_PREFIX_ITEMS = 12;
const WIDENED_CONTAINER_SUFFIX_ITEMS = 6;
const DEFAULT_SMALL_RECORD_MAX_CHILDREN = 12;
const DEFAULT_MAX_AUTO_RETAINED_ROOTS = 16;
const DEFAULT_MAX_INTERACTIVE_SEEDS = 64;
const WIDENED_MAX_INTERACTIVE_SEEDS = 256;
const DEFAULT_MAX_KEY_MATCH_SEEDS = 64;
const GOAL_EXACT_TOKEN_SCORE = 10;
const GOAL_PHRASE_SCORE = 25;
const INTERACTIVE_BASE_SCORE = 1;
const PRIMARY_REGION_BONUS = 2;
const KEY_ROLE_BONUS = 2;
const SLICE_ROW_EXPAND_HOPS = 2;
const NEIGHBOR_ROW_EXPAND_HOPS = 1;
const MIN_AUTO_TOKEN_CHARS = 2;
const MIN_PLURAL_STEM_CHARS = 4;
const BIT_IN_CONE = 1;
const BIT_SEED = 2;
const BIT_GOAL = 4;
const BIT_BARRIER = 8;
const BIT_INTERACTIVE = 16;
const BIT_PINNED = 32;
const BIT_HIDDEN = 64;
const BIT_SEED_BEARING = 128;

const FLAG_TRUE_ATTRIBUTES = new Set<string>([
  "blocking", "isBlocking", "modal", "isModal", "overlay", "isOverlay", "focused", "hasFocus",
  "active", "isActive", "selected", "isSelected", "checked", "pressed", "expanded", "changed",
  "modified", "dirty", "alert", "urgent", "error", "invalid", "required", "pinned", "highlighted", "current"
]);
const BARRIER_LAYER_VALUES = new Set<string>([
  "modal", "overlay", "barrier", "dialog", "popover", "popup", "drawer", "tooltip", "alert", "blocking", "floating", "foreground", "top"
]);
const FLAG_ATTR_BIT_KIND = 1;
const FLAG_ATTR_BIT_BARRIER_BOOL = 2;
const FLAG_ATTR_BIT_LAYER = 4;
const FLAG_ATTR_BIT_GOAL_KEY = 8;

const BARRIER_KIND_VALUES = new Set<string>([
  "dialog", "alertdialog", "alert_dialog", "modal", "barrier", "overlay", "alert", "status", "notification", "confirmation", "prompt", "blocker", "interstitial", "gate", "drawer", "popover"
]);
const COLLECTION_KIND_VALUES = new Set<string>([
  "grid", "data_grid", "datagrid", "matrix", "sheet", "spreadsheet", "treegrid", "table", "list", "feed", "results", "gallery", "rowgroup", "row_group", "grid_body", "body_group", "collection", "listbox", "tree"
]);
const HEADER_KIND_VALUES = new Set<string>([
  "header", "header_row", "column_header_row", "header_group", "grid_header", "columnheader", "column_header", "header_cell", "grid_header_cell", "rowheader", "row_header", "table_header"
]);
const PRIMARY_REGION_KIND_VALUES = new Set<string>([
  "main", "primary", "workspace", "content", "dialog", "alertdialog", "modal", "form", "toolbar", "navigation"
]);
const AUTO_GOAL_STOP_WORDS = new Set<string>([
  "the", "and", "for", "with", "from", "that", "this", "into", "onto", "are", "was", "were", "not", "has", "have", "had", "all", "any", "get", "set", "true", "false",
  "null", "undefined", "node", "nodes", "item", "items", "row", "rows", "cell", "cells", "entry", "entries", "record", "records", "list", "grid", "table", "group", "panel",
  "region", "section", "container", "text", "label", "name", "value", "kind", "role", "type", "attr", "var", "val", "present", "offers", "action", "child", "sibling",
  "index", "eq", "neq", "lt", "lte", "gt", "gte", "contains", "in", "matches", "concept"
]);

/** Requested pruning mode controlling cone tightness and collection slicing. */
export type FocusConeMode = "focused" | "extraction_wide" | "widened" | "full";
/** Effective mode recorded on `FocusConeCompletenessMask`. */
export type FocusConeMaskMode = "focused" | "widened" | "full";
/** Fail-closed completeness metadata returned alongside every focus-cone pruning call. */
export type FocusConeCompletenessMask = {
  readonly pruned: boolean;
  readonly mode: FocusConeMaskMode;
  readonly originalNodeCount: number;
  readonly retainedNodeCount: number;
  readonly prunedNodeCount: number;
  readonly prunedAncestorIds: readonly string[];
  readonly hasOmittedInteractiveNodes: boolean;
  readonly reductionRatio: number;
};
/** Timing and selection counters describing one focus-cone pruning pass. */
export type FocusConeStats = {
  readonly elapsedMs: number;
  readonly activationThreshold: number;
  readonly seedCount: number;
  readonly goalMatchCount: number;
  readonly barrierSeedCount: number;
  readonly interactiveSeedCount: number;
  readonly pinnedSeedCount: number;
  readonly ancestorClosureCount: number;
  readonly containerSliceCount: number;
  readonly extractedGoalTermCount: number;
};
/** Fail-closed signal trigger name that forces widening to the full unpruned view. */
export type FocusConeWidenTrigger = "knowledgeGap" | "zeroCandidates" | "extractionRefuted" | "expectationMismatch";
/** Fail-closed trigger object inspected by `shouldWidenFocusCone`. */
export type FocusConeWidenSignal = {
  readonly knowledgeGap?: boolean | undefined;
  readonly zeroCandidates?: boolean | undefined;
  readonly extractionRefuted?: boolean | undefined;
  readonly expectationMismatch?: boolean | undefined;
};
/** Extracted normalized goal tokens and multi-word phrases used for Pass 1 seed matching. */
export type GoalFocusTerms = { readonly tokens: ReadonlySet<string>; readonly phrases: readonly string[] };
/** Configuration options for `pruneViewToFocusCone`. */
export type FocusConeOptions = {
  readonly mode?: FocusConeMode | undefined;
  readonly goal?: GoalSpec | undefined;
  readonly goalText?: string | undefined;
  readonly goalTerms?: readonly string[] | undefined;
  readonly pinnedNodeIds?: readonly string[] | ReadonlySet<string> | undefined;
  readonly minNodesToPrune?: number | undefined;
  readonly descendantHops?: number | undefined;
  readonly siblingContext?: number | undefined;
  readonly containerSliceThreshold?: number | undefined;
  readonly containerPrefixItems?: number | undefined;
  readonly containerSuffixItems?: number | undefined;
  readonly smallRecordMaxChildren?: number | undefined;
  readonly maxInteractiveSeeds?: number | undefined;
  readonly maxKeyMatchSeeds?: number | undefined;
};
/** Result bundle produced by `pruneViewToFocusCone`. */
export type FocusConePruneResult = { readonly view: EnvironmentView; readonly mask: FocusConeCompletenessMask; readonly stats: FocusConeStats };
type FlatTree = { readonly nodes: EnvironmentNode[]; readonly parentIdx: number[]; readonly depth: number[]; readonly childStart: number[]; readonly childEnd: number[]; readonly rootCount: number };
type InteractiveCandidate = { readonly idx: number; readonly score: number; readonly depth: number };

const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const nowMs = (): number => (typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now());
const isAsciiUpper = (code: number): boolean => code >= 65 && code <= 90;
const isAsciiLowerOrDigit = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 48 && code <= 57);

/** Splits ASCII camelCase, snake_case, kebab-case, and punctuation into lowercase tokens. */
function tokenizeInto(raw: string, out: string[]): void {
  const len = raw.length;
  let start = -1;
  for (let i = 0; i <= len; i += 1) {
    const code = i < len ? raw.charCodeAt(i) : 0;
    const isWord = i < len && (isAsciiUpper(code) || isAsciiLowerOrDigit(code));
    if (isWord) {
      if (start === -1) {
        start = i;
      } else if (i > start && isAsciiUpper(code)) {
        const prev = raw.charCodeAt(i - 1);
        const next = i + 1 < len ? raw.charCodeAt(i + 1) : 0;
        const nextLower = next >= 97 && next <= 122;
        if (isAsciiLowerOrDigit(prev) || (isAsciiUpper(prev) && nextLower)) {
          out.push(raw.substring(start, i).toLowerCase());
          start = i;
        }
      }
    } else if (start !== -1) {
      out.push(raw.substring(start, i).toLowerCase());
      start = -1;
    }
  }
}

function addTokens(raw: string, tokens: Set<string>, phrases: Set<string>, filterStops: boolean): void {
  const parts: string[] = [];
  tokenizeInto(raw, parts);
  if (parts.length > 1) {
    phrases.add(parts.join(" "));
  }
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part.length < MIN_AUTO_TOKEN_CHARS) continue;
    if (filterStops && AUTO_GOAL_STOP_WORDS.has(part)) continue;
    tokens.add(part);
  }
}

function addTermList(list: readonly string[] | undefined, tokens: Set<string>, phrases: Set<string>, filterStops: boolean): void {
  if (list === undefined) return;
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (entry !== undefined && entry.length > 0) addTokens(entry, tokens, phrases, filterStops);
  }
}

function collectFactTerm(term: FactTerm, tokens: Set<string>, phrases: Set<string>): void {
  if (term.kind === "literal") {
    if (typeof term.value === "string") addTokens(term.value, tokens, phrases, true);
    else if (typeof term.value === "number" && Number.isFinite(term.value)) tokens.add(String(term.value));
  } else if (term.kind === "variable") {
    addTokens(term.name, tokens, phrases, true);
  }
}

function collectFactAtom(atom: FactAtom, tokens: Set<string>, phrases: Set<string>): void {
  addTokens(atom.predicate, tokens, phrases, true);
  for (let i = 0; i < atom.args.length; i += 1) collectFactTerm(atom.args[i]!, tokens, phrases);
}

function collectClauses(clauses: readonly ConditionClause[] | undefined, tokens: Set<string>, phrases: Set<string>): void {
  if (clauses === undefined) return;
  for (let i = 0; i < clauses.length; i += 1) collectFactAtom(clauses[i]!.atom, tokens, phrases);
}

function collectFieldClause(
  item: { readonly field: string; readonly value: FactTerm; readonly unit?: string | undefined; readonly targetFields?: readonly string[] | undefined },
  tokens: Set<string>,
  phrases: Set<string>
): void {
  addTokens(item.field, tokens, phrases, true);
  collectFactTerm(item.value, tokens, phrases);
  if (item.unit !== undefined) addTokens(item.unit, tokens, phrases, true);
  addTermList(item.targetFields, tokens, phrases, true);
}

function collectFilterExpr(expr: GoalFilterExpr | undefined, tokens: Set<string>, phrases: Set<string>): void {
  if (expr === undefined) return;
  if (expr.kind === "and" || expr.kind === "or") {
    for (let i = 0; i < expr.exprs.length; i += 1) collectFilterExpr(expr.exprs[i], tokens, phrases);
    return;
  }
  if (expr.kind === "not") {
    collectFilterExpr(expr.expr, tokens, phrases);
    return;
  }
  collectFieldClause(expr, tokens, phrases);
}

function collectGoalSpec(goal: GoalSpec, tokens: Set<string>, phrases: Set<string>): void {
  if (goal.constraints !== undefined) {
    for (let i = 0; i < goal.constraints.length; i += 1) collectFieldClause(goal.constraints[i]!, tokens, phrases);
  }
  if (goal.select !== undefined) {
    addTokens(goal.select.targetVar, tokens, phrases, true);
    if (goal.select.orderBy !== undefined) addTokens(goal.select.orderBy, tokens, phrases, true);
  }
  collectClauses(goal.verify, tokens, phrases);
  if (goal.inputBindings !== undefined) {
    for (const key in goal.inputBindings) {
      if (!Object.hasOwn(goal.inputBindings, key)) continue;
      addTokens(key, tokens, phrases, true);
      const value = goal.inputBindings[key];
      if (typeof value === "string") addTokens(value, tokens, phrases, true);
      else if (typeof value === "number" && Number.isFinite(value)) tokens.add(String(value));
    }
  }
  if (goal.kind === "achieve_facts") {
    collectClauses(goal.facts, tokens, phrases);
  } else if (goal.kind === "extract_data") {
    addTermList(goal.fields, tokens, phrases, true);
    if (goal.fromPattern !== undefined) collectFactAtom(goal.fromPattern, tokens, phrases);
    collectFilterExpr(goal.filter, tokens, phrases);
    if (goal.extraction !== undefined) {
      if (goal.extraction.sourceHint !== undefined) addTokens(goal.extraction.sourceHint, tokens, phrases, true);
      addTermList(goal.extraction.optionalFields, tokens, phrases, true);
      if (goal.extraction.sort !== undefined) addTokens(goal.extraction.sort.field, tokens, phrases, true);
      if (Array.isArray(goal.extraction.dedupeBy)) addTermList(goal.extraction.dedupeBy, tokens, phrases, true);
    }
  } else if (goal.kind === "sequence") {
    for (let i = 0; i < goal.steps.length; i += 1) collectGoalSpec(goal.steps[i]!, tokens, phrases);
  } else if (goal.kind === "any_of") {
    for (let i = 0; i < goal.alternatives.length; i += 1) collectGoalSpec(goal.alternatives[i]!, tokens, phrases);
  } else {
    collectGoalSpec(goal.source, tokens, phrases);
    collectGoalSpec(goal.itemGoal, tokens, phrases);
  }
}

/** Extracts normalized domain-neutral tokens and phrases from goal inputs. */
export function extractGoalFocusTerms(goal?: GoalSpec, goalText?: string, explicitTerms?: readonly string[]): GoalFocusTerms {
  const tokens = new Set<string>();
  const phraseSet = new Set<string>();
  if (goal !== undefined) collectGoalSpec(goal, tokens, phraseSet);
  if (goalText !== undefined && goalText.length > 0) addTokens(goalText, tokens, phraseSet, true);
  addTermList(explicitTerms, tokens, phraseSet, false);
  return { tokens, phrases: [...phraseSet].sort(compareCodeUnits) };
}

function getKindValue(node: EnvironmentNode): string | undefined {
  const attrs = node.attributes;
  const raw = attrs.role ?? attrs.kind ?? attrs.type ?? attrs.nodeType ?? attrs.node_type;
  return typeof raw === "string" && raw.length > 0 ? raw.trim().toLowerCase() : undefined;
}

function hasKindIn(node: EnvironmentNode, kinds: ReadonlySet<string>): boolean {
  const kind = getKindValue(node);
  return kind !== undefined && kinds.has(kind);
}

function isKindAttrKey(key: string): boolean {
  return key === "role" || key === "kind" || key === "type" || key === "nodeType" || key === "node_type";
}

function buildGoalQuickRegex(goalTerms: GoalFocusTerms): RegExp | undefined {
  const source: Iterable<string> = goalTerms.tokens.size > 0 ? goalTerms.tokens : goalTerms.phrases;
  const escaped: string[] = [];
  for (const term of source) escaped.push(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return escaped.length > 0 ? new RegExp(escaped.join("|"), "i") : undefined;
}

function tokenMatchesSet(token: string, goalTokens: ReadonlySet<string>): boolean {
  return goalTokens.has(token) || (token.length >= MIN_PLURAL_STEM_CHARS && token.charCodeAt(token.length - 1) === 115 && goalTokens.has(token.substring(0, token.length - 1)));
}

function classifyAttrKey(key: string, goalTerms: GoalFocusTerms | undefined, table: Record<string, number>, scratch: string[]): number {
  const existing = table[key];
  if (existing !== undefined) return existing;
  let bits = 0;
  if (isKindAttrKey(key)) bits |= FLAG_ATTR_BIT_KIND;
  if (FLAG_TRUE_ATTRIBUTES.has(key)) bits |= FLAG_ATTR_BIT_BARRIER_BOOL;
  if (key === "layer") bits |= FLAG_ATTR_BIT_LAYER;
  if (goalTerms !== undefined) {
    scratch.length = 0;
    tokenizeInto(key, scratch);
    for (let i = 0; i < scratch.length; i += 1) {
      if (tokenMatchesSet(scratch[i]!, goalTerms.tokens)) {
        bits |= FLAG_ATTR_BIT_GOAL_KEY;
        break;
      }
    }
  }
  table[key] = bits;
  return bits;
}

function scoreStringValue(raw: string, goalTerms: GoalFocusTerms, quickRe: RegExp | undefined, tokenScratch: string[], matchedTokens: Set<string>): number {
  if (quickRe !== undefined && !quickRe.test(raw)) return 0;
  let score = 0;
  tokenScratch.length = 0;
  tokenizeInto(raw, tokenScratch);
  for (let i = 0; i < tokenScratch.length; i += 1) {
    const token = tokenScratch[i]!;
    if (tokenMatchesSet(token, goalTerms.tokens) && !matchedTokens.has(token)) {
      matchedTokens.add(token);
      score += GOAL_EXACT_TOKEN_SCORE;
    }
  }
  if (goalTerms.phrases.length > 0 && tokenScratch.length > 1) {
    const joined = tokenScratch.join(" ");
    for (let i = 0; i < goalTerms.phrases.length; i += 1) {
      if (joined.includes(goalTerms.phrases[i]!)) score += GOAL_PHRASE_SCORE;
    }
  }
  return score;
}

function scoreAttributeValue(value: EnvironmentNodeAttributeValue, goalTerms: GoalFocusTerms, quickRe: RegExp | undefined, tokenScratch: string[], matchedTokens: Set<string>): number {
  if (typeof value === "string") return scoreStringValue(value, goalTerms, quickRe, tokenScratch, matchedTokens);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0;
    const text = String(value);
    if (goalTerms.tokens.has(text) && !matchedTokens.has(text)) {
      matchedTokens.add(text);
      return GOAL_EXACT_TOKEN_SCORE;
    }
    return 0;
  }
  if (typeof value === "boolean") return 0;
  let score = 0;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (typeof value[i] === "string") score += scoreStringValue(value[i] as string, goalTerms, quickRe, tokenScratch, matchedTokens);
    }
    return score;
  }
  const record = value as Readonly<Record<string, unknown>>;
  for (const key in record) {
    if (Object.hasOwn(record, key) && typeof record[key] === "string") {
      score += scoreStringValue(record[key] as string, goalTerms, quickRe, tokenScratch, matchedTokens);
    }
  }
  return score;
}

/** Fast iterative node-count check exiting early once count exceeds optional `limit`. */
function countNodesExceeds(roots: readonly EnvironmentNode[], limit?: number): { readonly exceeds: boolean; readonly total: number } {
  const stack: EnvironmentNode[] = [...roots];
  let total = 0;
  while (stack.length > 0) {
    const node = stack.pop()!;
    total += 1;
    if (limit !== undefined && total > limit) return { exceeds: true, total };
    if (node.children !== undefined) {
      for (let i = 0; i < node.children.length; i += 1) stack.push(node.children[i]!);
    }
  }
  return { exceeds: false, total };
}

/** Flattens the tree in BFS order so each parent's children sit in one contiguous range. */
function flattenBfs(roots: readonly EnvironmentNode[]): FlatTree {
  const nodes: EnvironmentNode[] = [...roots];
  const parentIdx: number[] = roots.map(() => -1);
  const depth: number[] = roots.map(() => 0);
  const childStart: number[] = roots.map(() => 0);
  const childEnd: number[] = roots.map(() => 0);
  for (let i = 0; i < nodes.length; i += 1) {
    const children = nodes[i]!.children;
    const start = nodes.length;
    if (children !== undefined && children.length > 0) {
      const nextDepth = depth[i]! + 1;
      for (let c = 0; c < children.length; c += 1) {
        nodes.push(children[c]!);
        parentIdx.push(i);
        depth.push(nextDepth);
        childStart.push(0);
        childEnd.push(0);
      }
    }
    childStart[i] = start;
    childEnd[i] = nodes.length;
  }
  return { nodes, parentIdx, depth, childStart, childEnd, rootCount: roots.length };
}

function unprunedResult(view: EnvironmentView, totalNodes: number, threshold: number, extractedGoalTermCount: number, startMs: number): FocusConePruneResult {
  return {
    view,
    mask: { pruned: false, mode: "full", originalNodeCount: totalNodes, retainedNodeCount: totalNodes, prunedNodeCount: 0, prunedAncestorIds: [], hasOmittedInteractiveNodes: false, reductionRatio: 0 },
    stats: { elapsedMs: nowMs() - startMs, activationThreshold: threshold, seedCount: 0, goalMatchCount: 0, barrierSeedCount: 0, interactiveSeedCount: 0, pinnedSeedCount: 0, ancestorClosureCount: 0, containerSliceCount: 0, extractedGoalTermCount }
  };
}

function compareInteractiveCandidates(left: InteractiveCandidate, right: InteractiveCandidate): number {
  if (left.score !== right.score) return right.score - left.score;
  if (left.depth !== right.depth) return left.depth - right.depth;
  return left.idx - right.idx;
}

function expandDescendants(tree: FlatTree, flags: Uint8Array, originIdx: number, maxHops: number, sliceThreshold: number): void {
  if (maxHops <= 0) return;
  const queueIdx: number[] = [originIdx];
  const queueHop: number[] = [0];
  for (let q = 0; q < queueIdx.length; q += 1) {
    const idx = queueIdx[q]!;
    const start = tree.childStart[idx]!;
    const end = tree.childEnd[idx]!;
    if (end === start || end - start > sliceThreshold) continue;
    const nextHop = queueHop[q]! + 1;
    for (let c = start; c < end; c += 1) {
      if ((flags[c]! & BIT_HIDDEN) !== 0) continue;
      flags[c] = flags[c]! | BIT_IN_CONE;
      if (nextHop < maxHops) {
        queueIdx.push(c);
        queueHop.push(nextHop);
      }
    }
  }
}

function markAncestorChain(tree: FlatTree, flags: Uint8Array, idx: number, isSeedBearing: boolean): number {
  let added = 0;
  let current = idx;
  while (current >= 0) {
    const prev = flags[current]!;
    if ((prev & BIT_IN_CONE) === 0) added += 1;
    flags[current] = isSeedBearing ? (prev | BIT_IN_CONE | BIT_SEED_BEARING) : (prev | BIT_IN_CONE);
    current = tree.parentIdx[current]!;
  }
  return added;
}

function sliceRange(tree: FlatTree, flags: Uint8Array, rangeStart: number, rangeEnd: number, prefixItems: number, suffixItems: number, siblingContext: number, sliceThreshold: number): void {
  const count = rangeEnd - rangeStart;
  if (count <= 0) return;
  const seedPositions: number[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const childIdx = rangeStart + offset;
    const f = flags[childIdx]!;
    if ((f & BIT_SEED_BEARING) !== 0) seedPositions.push(offset);
    if ((f & BIT_HIDDEN) !== 0) continue;
    if (offset < prefixItems || offset >= count - suffixItems || hasKindIn(tree.nodes[childIdx]!, HEADER_KIND_VALUES)) {
      flags[childIdx] = flags[childIdx]! | BIT_IN_CONE;
      expandDescendants(tree, flags, childIdx, SLICE_ROW_EXPAND_HOPS, sliceThreshold);
    }
  }
  if (siblingContext <= 0) return;
  for (let s = 0; s < seedPositions.length; s += 1) {
    const pos = seedPositions[s]!;
    const lo = Math.max(0, pos - siblingContext);
    const hi = Math.min(count - 1, pos + siblingContext);
    for (let offset = lo; offset <= hi; offset += 1) {
      if (offset === pos) continue;
      const neighborIdx = rangeStart + offset;
      if ((flags[neighborIdx]! & (BIT_HIDDEN | BIT_IN_CONE)) !== 0) continue;
      flags[neighborIdx] = flags[neighborIdx]! | BIT_IN_CONE;
      expandDescendants(tree, flags, neighborIdx, NEIGHBOR_ROW_EXPAND_HOPS, sliceThreshold);
    }
  }
}

function buildPrunedView(view: EnvironmentView, tree: FlatTree, flags: Uint8Array) {
  const n = tree.nodes.length;
  const rebuilt: (EnvironmentNode | undefined)[] = new Array(n);
  const prunedAncestorIds: string[] = [];
  let coneNodeTotal = 0;
  let hasOmittedInteractiveNodes = false;

  for (let i = n - 1; i >= 0; i -= 1) {
    const f = flags[i]!;
    if ((f & BIT_IN_CONE) === 0) {
      if ((f & BIT_HIDDEN) === 0 && (f & BIT_INTERACTIVE) !== 0) hasOmittedInteractiveNodes = true;
      continue;
    }
    coneNodeTotal += 1;
    const node = tree.nodes[i]!;
    const start = tree.childStart[i]!;
    const end = tree.childEnd[i]!;
    if (start === end) {
      rebuilt[i] = node;
      continue;
    }
    let anyChildPruned = false;
    let anyChildRebuilt = false;
    for (let c = start; c < end; c += 1) {
      const childOut = rebuilt[c];
      if (childOut === undefined) anyChildPruned = true;
      else if (childOut !== tree.nodes[c]) anyChildRebuilt = true;
    }
    if (!anyChildPruned && !anyChildRebuilt) {
      rebuilt[i] = node;
      continue;
    }
    const nextChildren: EnvironmentNode[] = [];
    for (let c = start; c < end; c += 1) {
      const childOut = rebuilt[c];
      if (childOut !== undefined) nextChildren.push(childOut);
    }
    if (anyChildPruned) prunedAncestorIds.push(node.ref);
    rebuilt[i] = {
      ref: node.ref,
      attributes: node.attributes,
      ...(node.secret !== undefined ? { secret: node.secret } : {}),
      ...(node.actions !== undefined ? { actions: node.actions } : {}),
      ...(node.hidden !== undefined ? { hidden: node.hidden } : {}),
      ...(nextChildren.length > 0 ? { children: nextChildren } : {})
    };
  }
  const nextRoots: EnvironmentNode[] = [];
  for (let r = 0; r < tree.rootCount; r += 1) {
    if (rebuilt[r] !== undefined) nextRoots.push(rebuilt[r]!);
  }
  prunedAncestorIds.sort(compareCodeUnits);
  const nextView: EnvironmentView = {
    nodes: nextRoots,
    settled: view.settled,
    ...(view.context !== undefined ? { context: view.context } : {})
  };
  return { nextView, coneNodeTotal, prunedAncestorIds, hasOmittedInteractiveNodes };
}

/**
 * Prunes a large `EnvironmentView` to a deterministic goal-conditioned focus cone
 * with a fail-closed `FocusConeCompletenessMask`. Zero web vocabulary, zero LLM calls.
 */
export function pruneViewToFocusCone(view: EnvironmentView, options: FocusConeOptions = {}): FocusConePruneResult {
  const startMs = nowMs();
  const threshold = options.minNodesToPrune ?? DEFAULT_MIN_NODES_TO_PRUNE;
  const requestedMode: FocusConeMode = options.mode ?? "focused";
  const isWide = requestedMode === "widened" || requestedMode === "extraction_wide";
  const isExtractionWide = requestedMode === "extraction_wide";
  const goalTerms = extractGoalFocusTerms(options.goal, options.goalText, options.goalTerms);
  if (requestedMode === "full") {
    return unprunedResult(view, countNodesExceeds(view.nodes).total, threshold, goalTerms.tokens.size, startMs);
  }
  const check = countNodesExceeds(view.nodes, threshold);
  if (!check.exceeds) {
    return unprunedResult(view, check.total, threshold, goalTerms.tokens.size, startMs);
  }
  const tree = flattenBfs(view.nodes);
  const n = tree.nodes.length;
  const flags = new Uint8Array(n);
  const descendantHops = options.descendantHops ?? (isWide ? WIDENED_DESCENDANT_HOPS : DEFAULT_DESCENDANT_HOPS);
  const siblingContext = options.siblingContext ?? DEFAULT_SIBLING_CONTEXT;
  const sliceThreshold = options.containerSliceThreshold ?? DEFAULT_CONTAINER_SLICE_THRESHOLD;
  const prefixItems = options.containerPrefixItems ?? (isWide ? WIDENED_CONTAINER_PREFIX_ITEMS : DEFAULT_CONTAINER_PREFIX_ITEMS);
  const suffixItems = options.containerSuffixItems ?? (isWide ? WIDENED_CONTAINER_SUFFIX_ITEMS : DEFAULT_CONTAINER_SUFFIX_ITEMS);
  const smallRecordMax = options.smallRecordMaxChildren ?? DEFAULT_SMALL_RECORD_MAX_CHILDREN;
  const maxInteractiveSeeds = options.maxInteractiveSeeds ?? (isWide ? WIDENED_MAX_INTERACTIVE_SEEDS : DEFAULT_MAX_INTERACTIVE_SEEDS);
  const maxKeyMatchSeeds = options.maxKeyMatchSeeds ?? DEFAULT_MAX_KEY_MATCH_SEEDS;
  const pinnedSet = options.pinnedNodeIds === undefined ? undefined : options.pinnedNodeIds instanceof Set ? options.pinnedNodeIds : new Set<string>(options.pinnedNodeIds);
  const hasGoalTerms = goalTerms.tokens.size > 0 || goalTerms.phrases.length > 0;
  const goalQuickRe = hasGoalTerms ? buildGoalQuickRegex(goalTerms) : undefined;
  const keyMatchCandidates = hasGoalTerms ? new Map<string, number[]>() : undefined;
  const attrKeyInfo: Record<string, number> = Object.create(null);
  const kindInfo: Record<string, number> = Object.create(null);
  const interactiveCandidates: InteractiveCandidate[] = [];
  const tokenScratch: string[] = [];
  const matchedTokens = new Set<string>();
  const inLargeCollection = new Uint8Array(n);
  const inBarrierSubtree = new Uint8Array(n);
  const flatRootCollection = tree.rootCount > sliceThreshold;
  let goalMatchCount = 0;
  let barrierSeedCount = 0;
  let pinnedSeedCount = 0;
  let interactiveSeedCount = 0;

  for (let i = 0; i < n; i += 1) {
    const p = tree.parentIdx[i]!;
    const node = tree.nodes[i]!;
    if (node.hidden === true || (p >= 0 && (flags[p]! & BIT_HIDDEN) !== 0)) flags[i] = flags[i]! | BIT_HIDDEN;
    const isInteractive = node.actions !== undefined && node.actions.length > 0;
    if (isInteractive) flags[i] = flags[i]! | BIT_INTERACTIVE;
    if (pinnedSet !== undefined && pinnedSet.has(node.ref)) {
      flags[i] = flags[i]! | BIT_PINNED | BIT_SEED;
      pinnedSeedCount += 1;
    }
    const isHidden = (flags[i]! & BIT_HIDDEN) !== 0;
    const secretSet = !isHidden && node.secret !== undefined && node.secret.length > 0 ? new Set<string>(node.secret) : undefined;
    let isBarrier = false;
    let hasKind = false;
    let isPrimaryKind = false;
    let goalScore = 0;
    if (!isHidden) {
      if (matchedTokens.size > 0) matchedTokens.clear();
      const attrs = node.attributes;
      for (const key in attrs) {
        if (!Object.hasOwn(attrs, key) || (secretSet !== undefined && secretSet.has(key))) continue;
        const value = attrs[key];
        if (value === undefined) continue;
        const kBits = attrKeyInfo[key] ?? classifyAttrKey(key, hasGoalTerms ? goalTerms : undefined, attrKeyInfo, tokenScratch);
        if ((kBits & FLAG_ATTR_BIT_KIND) !== 0 && !hasKind && typeof value === "string" && value.length > 0) {
          hasKind = true;
          let kv = kindInfo[value];
          if (kv === undefined) {
            const norm = value.trim().toLowerCase();
            kv = (BARRIER_KIND_VALUES.has(norm) ? 1 : 0) | (PRIMARY_REGION_KIND_VALUES.has(norm) ? 2 : 0);
            kindInfo[value] = kv;
          }
          if ((kv & 1) !== 0) isBarrier = true;
          if ((kv & 2) !== 0) isPrimaryKind = true;
        }
        if (!isBarrier && (kBits & (FLAG_ATTR_BIT_BARRIER_BOOL | FLAG_ATTR_BIT_LAYER)) !== 0) {
          if ((kBits & FLAG_ATTR_BIT_BARRIER_BOOL) !== 0) {
            if (value === true || (typeof value === "string" && value.trim().toLowerCase() === "true")) isBarrier = true;
            else if (key === "current" && typeof value === "string") {
              const lower = value.trim().toLowerCase();
              if (lower.length > 0 && lower !== "false" && lower !== "none") isBarrier = true;
            }
          } else if (typeof value === "string" && BARRIER_LAYER_VALUES.has(value.trim().toLowerCase())) {
            isBarrier = true;
          }
        }
        if (hasGoalTerms) {
          goalScore += scoreAttributeValue(value, goalTerms, goalQuickRe, tokenScratch, matchedTokens);
          if ((kBits & FLAG_ATTR_BIT_GOAL_KEY) !== 0 && keyMatchCandidates !== undefined) {
            const list = keyMatchCandidates.get(key);
            if (list !== undefined) {
              if (list.length <= maxKeyMatchSeeds) list.push(i);
            } else keyMatchCandidates.set(key, [i]);
          }
        }
      }
    }
    const childCount = tree.childEnd[i]! - tree.childStart[i]!;
    const parentInBarrier = p >= 0 && inBarrierSubtree[p] === 1;
    if (isBarrier || parentInBarrier) inBarrierSubtree[i] = 1;
    if ((p >= 0 && !isBarrier && inLargeCollection[p] === 1) || childCount > sliceThreshold) inLargeCollection[i] = 1;
    if (isHidden) continue;

    if (isBarrier) {
      flags[i] = flags[i]! | BIT_BARRIER | BIT_SEED;
      barrierSeedCount += 1;
    }
    if (goalScore > 0) {
      flags[i] = flags[i]! | BIT_GOAL | BIT_SEED;
      goalMatchCount += 1;
    }
    if (isInteractive && (flags[i]! & BIT_SEED) === 0) {
      const insideLargeList = (p >= 0 && inLargeCollection[p] === 1) || (flatRootCollection && p < 0);
      if (parentInBarrier && !insideLargeList) {
        flags[i] = flags[i]! | BIT_BARRIER | BIT_SEED;
        barrierSeedCount += 1;
      } else if (!insideLargeList) {
        interactiveCandidates.push({
          idx: i,
          score: INTERACTIVE_BASE_SCORE + goalScore + (isPrimaryKind ? PRIMARY_REGION_BONUS : 0) + (hasKind ? KEY_ROLE_BONUS : 0),
          depth: tree.depth[i]!
        });
      }
    }
  }

  if (keyMatchCandidates !== undefined) {
    for (const indices of keyMatchCandidates.values()) {
      if (indices.length > maxKeyMatchSeeds) continue;
      for (let k = 0; k < indices.length; k += 1) {
        const idx = indices[k]!;
        if ((flags[idx]! & BIT_GOAL) === 0) {
          flags[idx] = flags[idx]! | BIT_GOAL | BIT_SEED;
          goalMatchCount += 1;
        }
      }
    }
  }
  if (interactiveCandidates.length > 0 && maxInteractiveSeeds > 0) {
    interactiveCandidates.sort(compareInteractiveCandidates);
    const keepCount = Math.min(interactiveCandidates.length, maxInteractiveSeeds);
    for (let k = 0; k < keepCount; k += 1) {
      flags[interactiveCandidates[k]!.idx] = flags[interactiveCandidates[k]!.idx]! | BIT_SEED;
      interactiveSeedCount += 1;
    }
  }
  if (tree.rootCount <= DEFAULT_MAX_AUTO_RETAINED_ROOTS) {
    for (let r = 0; r < tree.rootCount; r += 1) {
      if ((flags[r]! & BIT_HIDDEN) === 0) flags[r] = flags[r]! | BIT_IN_CONE;
    }
  }

  // Pass 2A: ancestor closure for every Pass 1 seed.
  let seedCount = 0;
  let ancestorClosureCount = 0;
  for (let i = 0; i < n; i += 1) {
    if ((flags[i]! & BIT_SEED) === 0) continue;
    seedCount += 1;
    ancestorClosureCount += markAncestorChain(tree, flags, i, (flags[i]! & (BIT_GOAL | BIT_BARRIER | BIT_PINNED)) !== 0);
  }

  // Pass 2B: bounded descendant expansion around non-large seeds and matched small records.
  for (let i = 0; i < n; i += 1) {
    if ((flags[i]! & BIT_SEED) === 0) continue;
    expandDescendants(tree, flags, i, descendantHops, sliceThreshold);
    if ((flags[i]! & (BIT_GOAL | BIT_PINNED)) === 0) continue;
    let ancestor = tree.parentIdx[i]!;
    let levelsUp = 0;
    while (ancestor >= 0 && levelsUp < 2) {
      if (tree.childEnd[ancestor]! - tree.childStart[ancestor]! > smallRecordMax) break;
      const ancParent = tree.parentIdx[ancestor]!;
      const ancParentLarge = ancParent >= 0 ? tree.childEnd[ancParent]! - tree.childStart[ancParent]! > sliceThreshold : flatRootCollection;
      expandDescendants(tree, flags, ancestor, SLICE_ROW_EXPAND_HOPS, smallRecordMax);
      if (ancParentLarge) break;
      ancestor = ancParent;
      levelsUp += 1;
    }
  }

  // Pass 2C: bounded slicing on retained large containers (or full retention in extraction_wide).
  let containerSliceCount = 0;
  if (flatRootCollection) {
    if (isExtractionWide) {
      for (let r = 0; r < tree.rootCount; r += 1) {
        if ((flags[r]! & BIT_HIDDEN) !== 0) continue;
        flags[r] = flags[r]! | BIT_IN_CONE;
        expandDescendants(tree, flags, r, descendantHops, sliceThreshold);
      }
    } else {
      sliceRange(tree, flags, 0, tree.rootCount, prefixItems, suffixItems, siblingContext, sliceThreshold);
      containerSliceCount += 1;
    }
  }
  for (let i = 0; i < n; i += 1) {
    if ((flags[i]! & BIT_IN_CONE) === 0) continue;
    const start = tree.childStart[i]!;
    const end = tree.childEnd[i]!;
    if (end - start <= sliceThreshold) continue;
    if (isExtractionWide && (hasKindIn(tree.nodes[i]!, COLLECTION_KIND_VALUES) || (flags[i]! & BIT_SEED_BEARING) !== 0)) {
      for (let c = start; c < end; c += 1) {
        if ((flags[c]! & BIT_HIDDEN) !== 0) continue;
        flags[c] = flags[c]! | BIT_IN_CONE;
        expandDescendants(tree, flags, c, descendantHops, sliceThreshold);
      }
      continue;
    }
    sliceRange(tree, flags, start, end, prefixItems, suffixItems, siblingContext, sliceThreshold);
    containerSliceCount += 1;
  }

  const built = buildPrunedView(view, tree, flags);
  const prunedNodeCount = n - built.coneNodeTotal;
  const pruned = prunedNodeCount > 0;
  const maskMode: FocusConeMaskMode = !pruned ? "full" : isWide ? "widened" : "focused";

  return {
    view: built.nextView,
    mask: {
      pruned, mode: maskMode, originalNodeCount: n, retainedNodeCount: built.coneNodeTotal,
      prunedNodeCount, prunedAncestorIds: built.prunedAncestorIds,
      hasOmittedInteractiveNodes: built.hasOmittedInteractiveNodes,
      reductionRatio: n > 0 ? prunedNodeCount / n : 0
    },
    stats: {
      elapsedMs: nowMs() - startMs, activationThreshold: threshold, seedCount, goalMatchCount,
      barrierSeedCount, interactiveSeedCount, pinnedSeedCount, ancestorClosureCount,
      containerSliceCount, extractedGoalTermCount: goalTerms.tokens.size
    }
  };
}

/**
 * Returns true when a pruned focus cone must widen to the unpruned full view
 * in response to a fail-closed signal, guaranteeing zero permanent recall loss.
 */
export function shouldWidenFocusCone(mask: FocusConeCompletenessMask, signal: FocusConeWidenSignal | FocusConeWidenTrigger): boolean {
  if (!mask.pruned || mask.mode === "full") return false;
  if (typeof signal === "string") {
    return signal === "knowledgeGap" || signal === "zeroCandidates" || signal === "extractionRefuted" || signal === "expectationMismatch";
  }
  return Boolean(signal.knowledgeGap || signal.zeroCandidates || signal.extractionRefuted || signal.expectationMismatch);
}
