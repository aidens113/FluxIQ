import type {
  DerivationStep,
  EvidenceGrade,
  FactAtom,
  FactTerm,
  KnowledgeLayer,
  TruthValue
} from "@fluxiq/contracts/connections";
import {
  RELATIONAL_PREDICATE_NAMES,
  bfsReach,
  bfsTwoPhase,
  compareCodeUnits
} from "../knowledge-base/index.ts";
import type { ClosedBinaryRelationName, CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { BuiltinAssertion } from "./text-match.ts";
import type { UnificationContext } from "./types.ts";

const LIT_PREFIX = "lit:";
const NODE_PREFIX = "node:";
const TRANSITIVE_MAX_DEPTH = 16;
const ANCESTOR_MAX_DEPTH = 32;
const CAUSAL_MAX_DEPTH = 8;
const MAX_ENUMERATED_PAIRS = 512;
const EMPTY_SET: ReadonlySet<string> = Object.freeze(new Set<string>());
const EMPTY_CHILDREN: readonly string[] = Object.freeze([]);

type OverlayRelationName = ClosedBinaryRelationName | "is_a";

const OVERLAY_PREDICATES: readonly string[] = [
  "is_a", "part_of", "contains", "inside", "equivalent_to", "disjoint_with",
  "opposite_of", "antonym_of", "precedes", "follows", "depends_on", "requires",
  "causes", "enables", "prevents", "subset_of", "member_of"
];
const SIMPLE_TRANSITIVE_IRREFLEXIVE: ReadonlySet<ClosedBinaryRelationName> = new Set([
  "part_of", "inside", "precedes", "depends_on", "requires", "causes"
]);
const SYMMETRIC_FALSE_PREDICATES: ReadonlySet<string> = new Set([
  "equivalent_to", "disjoint_with", "opposite_of", "antonym_of"
]);
const DIRECT_OVERLAY_PREDICATES: ReadonlySet<string> = new Set([
  "is_a", "inside", "depends_on", "requires", "causes", "enables", "prevents", "subset_of", "member_of"
]);

type DynamicEdgeMeta = {
  readonly sourceKind: "fact" | "observation";
  readonly sourceId: string;
  readonly layer?: KnowledgeLayer;
  readonly evidenceGrade: EvidenceGrade;
  readonly isCanonical: boolean;
};

type MutableOverlayTable = {
  readonly forward: Map<string, Set<string>>;
  readonly reverse: Map<string, Set<string>>;
  readonly meta: Map<string, DynamicEdgeMeta>;
};

type DynamicRelationOverlay = {
  readonly tables: Map<OverlayRelationName, MutableOverlayTable>;
  readonly explicitFalse: Map<OverlayRelationName, Set<string>>;
  readonly hasAnyPositiveDynamic: boolean;
  readonly hasDynamicRelation: (rel: OverlayRelationName) => boolean;
};

type CachedOverlayEntry = {
  readonly kb: CompiledKnowledgeBase;
  readonly derivedCount: number;
  readonly lastDerivedId: string | undefined;
  readonly extraRef: readonly unknown[];
  readonly extraCount: number;
  readonly overlay: DynamicRelationOverlay;
  graph?: MergedGraph;
};

const overlayCache = new WeakMap<WorkingMemoryState, CachedOverlayEntry>();
const nodeChildrenCache = new WeakMap<WorkingMemoryState, ReadonlyMap<string, readonly string[]>>();

const encodeTermKey = (term: FactTerm): string | undefined =>
  term.kind === "literal" && typeof term.value === "string"
    ? `${LIT_PREFIX}${term.value}`
    : term.kind === "nodeId" ? `${NODE_PREFIX}${term.nodeId}` : undefined;
const isLiteralKey = (key: string): boolean => key.startsWith(LIT_PREFIX);
const rawLiteralOf = (key: string): string => key.slice(LIT_PREFIX.length);
const displayLabel = (key: string): string => (isLiteralKey(key) ? rawLiteralOf(key) : key);
const edgeKey = (a: string, b: string): string => `${a}\0${b}`;
const disjointSourceId = (w: readonly [string, string]): string => `axiom:disjoint_with:${displayLabel(w[0])}:${displayLabel(w[1])}`;
const decodeKeyToTerm = (key: string): FactTerm =>
  key.startsWith(NODE_PREFIX)
    ? { kind: "nodeId", nodeId: key.slice(NODE_PREFIX.length) }
    : { kind: "literal", value: key.slice(LIT_PREFIX.length) };

function addSetEntry(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (set === undefined) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function addDynamicEdge(tables: Map<OverlayRelationName, MutableOverlayTable>, rel: OverlayRelationName, src: string, dst: string, meta: DynamicEdgeMeta): void {
  let table = tables.get(rel);
  if (table === undefined) {
    table = { forward: new Map(), reverse: new Map(), meta: new Map() };
    tables.set(rel, table);
  }
  addSetEntry(table.forward, src, dst);
  addSetEntry(table.reverse, dst, src);
  const key = edgeKey(src, dst);
  const prev = table.meta.get(key);
  if (prev === undefined || (meta.isCanonical && !prev.isCanonical) || (meta.isCanonical === prev.isCanonical && compareCodeUnits(meta.sourceId, prev.sourceId) < 0)) {
    table.meta.set(key, meta);
  }
}

function ingestDynamicAssertion(
  tables: Map<OverlayRelationName, MutableOverlayTable>,
  explicitFalse: Map<OverlayRelationName, Set<string>>,
  predicate: string,
  args: readonly FactTerm[],
  truth: TruthValue,
  metaBase: Omit<DynamicEdgeMeta, "isCanonical">,
  recordPositive: boolean
): boolean {
  if (args.length !== 2 || args[0] === undefined || args[1] === undefined) return false;
  const a = encodeTermKey(args[0]);
  const b = encodeTermKey(args[1]);
  if (a === undefined || b === undefined) return false;
  if (truth === "false") {
    if (predicate === "part_of") addSetEntry(explicitFalse, "part_of", edgeKey(a, b));
    else if (predicate === "contains") addSetEntry(explicitFalse, "part_of", edgeKey(b, a));
    else if (predicate === "precedes") addSetEntry(explicitFalse, "precedes", edgeKey(a, b));
    else if (predicate === "follows") addSetEntry(explicitFalse, "precedes", edgeKey(b, a));
    else if (SYMMETRIC_FALSE_PREDICATES.has(predicate)) {
      addSetEntry(explicitFalse, predicate as OverlayRelationName, edgeKey(a, b));
      addSetEntry(explicitFalse, predicate as OverlayRelationName, edgeKey(b, a));
    } else if (DIRECT_OVERLAY_PREDICATES.has(predicate)) {
      addSetEntry(explicitFalse, predicate as OverlayRelationName, edgeKey(a, b));
    }
    return false;
  }
  if (!recordPositive || truth !== "true") return false;
  const canonical: DynamicEdgeMeta = { ...metaBase, isCanonical: true };
  const folded: DynamicEdgeMeta = { ...metaBase, isCanonical: false };
  if (predicate === "member_of") {
    addDynamicEdge(tables, "member_of", a, b, canonical);
    return true;
  }
  if (a === b) return false;
  if (predicate === "contains") {
    addDynamicEdge(tables, "part_of", b, a, folded);
    return true;
  }
  if (predicate === "follows") {
    addDynamicEdge(tables, "precedes", b, a, folded);
    return true;
  }
  if (predicate === "equivalent_to" || predicate === "disjoint_with" || predicate === "opposite_of") {
    addDynamicEdge(tables, predicate, a, b, canonical);
    addDynamicEdge(tables, predicate, b, a, canonical);
    return true;
  }
  if (predicate === "antonym_of") {
    addDynamicEdge(tables, "antonym_of", a, b, canonical);
    addDynamicEdge(tables, "antonym_of", b, a, canonical);
    addDynamicEdge(tables, "opposite_of", a, b, folded);
    addDynamicEdge(tables, "opposite_of", b, a, folded);
    return true;
  }
  if (predicate === "requires") {
    addDynamicEdge(tables, "requires", a, b, canonical);
    addDynamicEdge(tables, "depends_on", a, b, folded);
    return true;
  }
  if (DIRECT_OVERLAY_PREDICATES.has(predicate) || predicate === "part_of" || predicate === "precedes") {
    addDynamicEdge(tables, predicate as OverlayRelationName, a, b, canonical);
    return true;
  }
  return false;
}

function getOverlayEntry(context: UnificationContext): CachedOverlayEntry {
  const { workingMemory, kb, derivedFacts, extraFacts } = context;
  const lastDerivedId = derivedFacts.length > 0 ? derivedFacts[derivedFacts.length - 1]?.id : undefined;
  const cached = overlayCache.get(workingMemory);
  if (cached !== undefined && cached.kb === kb && cached.derivedCount === derivedFacts.length && cached.lastDerivedId === lastDerivedId && cached.extraRef === extraFacts && cached.extraCount === extraFacts.length) {
    return cached;
  }
  const tables = new Map<OverlayRelationName, MutableOverlayTable>();
  const explicitFalse = new Map<OverlayRelationName, Set<string>>();
  let hasAnyPositiveDynamic = false;
  for (const pred of OVERLAY_PREDICATES) {
    for (const fact of kb.factsByPredicate.get(pred) ?? []) {
      if (fact.truth === "false") ingestDynamicAssertion(tables, explicitFalse, fact.predicate, fact.args, "false", { sourceKind: "fact", sourceId: fact.id, layer: fact.layer, evidenceGrade: fact.evidenceGrade }, false);
    }
    for (const obs of workingMemory.observationsByPredicate.get(pred) ?? []) {
      if (ingestDynamicAssertion(tables, explicitFalse, obs.predicate, obs.args, obs.truth, { sourceKind: "observation", sourceId: obs.id, evidenceGrade: obs.evidenceGrade }, true)) hasAnyPositiveDynamic = true;
    }
    for (const fact of context.derivedFactsByPredicate.get(pred) ?? []) {
      if (ingestDynamicAssertion(tables, explicitFalse, fact.predicate, fact.args, fact.truth, { sourceKind: "fact", sourceId: fact.id, layer: fact.layer, evidenceGrade: fact.evidenceGrade }, true)) hasAnyPositiveDynamic = true;
    }
  }
  for (const fact of extraFacts) {
    if (ingestDynamicAssertion(tables, explicitFalse, fact.predicate, fact.args, fact.truth ?? "true", { sourceKind: "fact", sourceId: fact.id, layer: fact.layer, evidenceGrade: fact.evidenceGrade }, true)) hasAnyPositiveDynamic = true;
  }
  const overlay: DynamicRelationOverlay = { tables, explicitFalse, hasAnyPositiveDynamic, hasDynamicRelation: (rel) => tables.has(rel) };
  const entry: CachedOverlayEntry = { kb, derivedCount: derivedFacts.length, lastDerivedId, extraRef: extraFacts, extraCount: extraFacts.length, overlay };
  overlayCache.set(workingMemory, entry);
  return entry;
}

function getMergedGraph(context: UnificationContext): MergedGraph {
  const entry = getOverlayEntry(context);
  if (entry.graph === undefined) {
    entry.graph = createMergedGraph(context, entry.overlay);
  }
  return entry.graph;
}

function getNodeChildrenIndex(workingMemory: WorkingMemoryState): ReadonlyMap<string, readonly string[]> {
  const cached = nodeChildrenCache.get(workingMemory);
  if (cached !== undefined) return cached;
  const children = new Map<string, string[]>();
  for (const node of workingMemory.nodes.values()) {
    if (node.parentId === undefined) continue;
    let list = children.get(node.parentId);
    if (list === undefined) {
      list = [];
      children.set(node.parentId, list);
    }
    list.push(node.nodeId);
  }
  nodeChildrenCache.set(workingMemory, children);
  return children;
}

function collectNodeAncestors(workingMemory: WorkingMemoryState, startId: string): string[] {
  const ancestors: string[] = [];
  const visited = new Set<string>([startId]);
  let currentId: string = startId;
  for (let depth = 0; depth < ANCESTOR_MAX_DEPTH; depth += 1) {
    const parentId: string | undefined = workingMemory.nodes.get(currentId)?.parentId;
    if (parentId === undefined || visited.has(parentId)) break;
    visited.add(parentId);
    ancestors.push(parentId);
    currentId = parentId;
  }
  return ancestors;
}

function resolveAncestorOf(atom: FactAtom, workingMemory: WorkingMemoryState): readonly BuiltinAssertion[] {
  const [term0, term1] = atom.args;
  if (term0 === undefined || term1 === undefined) return [];
  if (term0.kind !== "variable" && term0.kind !== "nodeId") return [];
  if (term1.kind !== "variable" && term1.kind !== "nodeId") return [];
  const nodeId = term0.kind === "nodeId" ? term0.nodeId : undefined;
  const ancId = term1.kind === "nodeId" ? term1.nodeId : undefined;
  const emit = (child: string, anc: string): BuiltinAssertion =>
    buildAssertion("ancestor_of", `${NODE_PREFIX}${child}`, `${NODE_PREFIX}${anc}`, "true", `obs:ancestor_of:${child}:${anc}`, { sourceKind: "observation", evidenceGrade: "observed_fact" });

  if (nodeId !== undefined && ancId !== undefined) {
    if (nodeId === ancId) {
      return [buildAssertion("ancestor_of", `${NODE_PREFIX}${nodeId}`, `${NODE_PREFIX}${ancId}`, "false", `axiom:irreflexive:ancestor_of:${nodeId}`)];
    }
    const fwd = collectNodeAncestors(workingMemory, nodeId).includes(ancId);
    const rev = collectNodeAncestors(workingMemory, ancId).includes(nodeId);
    if (fwd && !rev) return [emit(nodeId, ancId)];
    if (!fwd && rev) {
      return [buildAssertion("ancestor_of", `${NODE_PREFIX}${nodeId}`, `${NODE_PREFIX}${ancId}`, "false", `axiom:antisymmetric:ancestor_of:${nodeId}:${ancId}`)];
    }
    return [];
  }
  if (nodeId !== undefined) {
    return collectNodeAncestors(workingMemory, nodeId).sort(compareCodeUnits).map((anc) => emit(nodeId, anc));
  }
  if (ancId !== undefined) {
    const childrenIndex = getNodeChildrenIndex(workingMemory);
    const descendants: string[] = [];
    const visited = new Set<string>([ancId]);
    let frontier: string[] = [ancId];
    for (let depth = 0; depth < ANCESTOR_MAX_DEPTH && frontier.length > 0; depth += 1) {
      const nextFrontier: string[] = [];
      for (const cur of frontier) {
        for (const childId of childrenIndex.get(cur) ?? EMPTY_CHILDREN) {
          if (visited.has(childId)) continue;
          visited.add(childId);
          descendants.push(childId);
          nextFrontier.push(childId);
        }
      }
      frontier = nextFrontier;
    }
    return descendants.sort(compareCodeUnits).map((child) => emit(child, ancId));
  }
  const out: BuiltinAssertion[] = [];
  for (const id of [...workingMemory.nodes.keys()].sort(compareCodeUnits)) {
    for (const anc of collectNodeAncestors(workingMemory, id).sort(compareCodeUnits)) {
      out.push(emit(id, anc));
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

type MergedGraph = {
  readonly forward: (rel: OverlayRelationName, sourceKey: string) => ReadonlySet<string>;
  readonly reverse: (rel: OverlayRelationName, targetKey: string) => ReadonlySet<string>;
  readonly sources: (rel: OverlayRelationName) => ReadonlySet<string>;
  readonly directMeta: (rel: ClosedBinaryRelationName, src: string, dst: string) => DynamicEdgeMeta | undefined;
  readonly isExplicitFalse: (rel: OverlayRelationName, aKey: string, bKey: string) => boolean;
  readonly reachable: (rel: ClosedBinaryRelationName, sourceKey: string, maxDepth: number) => ReadonlySet<string>;
  readonly reaching: (rel: ClosedBinaryRelationName, targetKey: string, maxDepth: number) => ReadonlySet<string>;
  readonly equivalenceClass: (termKey: string) => ReadonlySet<string>;
  readonly isSubtype: (childKey: string, ancestorKey: string) => boolean;
  readonly areDisjoint: (aKey: string, bKey: string) => { readonly disjoint: boolean; readonly witness?: readonly [string, string] };
  readonly disjointPartners: (termKey: string) => ReadonlySet<string>;
};

const liftSet = (rawSet: ReadonlySet<string>): ReadonlySet<string> => {
  if (rawSet.size === 0) return EMPTY_SET;
  const lifted = new Set<string>();
  for (const item of rawSet) lifted.add(`${LIT_PREFIX}${item}`);
  return lifted;
};
const unionSets = (left: ReadonlySet<string>, right: ReadonlySet<string>): ReadonlySet<string> => {
  if (left.size === 0) return right;
  if (right.size === 0) return left;
  const combined = new Set(left);
  for (const item of right) combined.add(item);
  return combined;
};

function createMergedGraph(context: UnificationContext, overlay: DynamicRelationOverlay): MergedGraph {
  const { kb } = context;
  let staticIsAChildren: Map<string, Set<string>> | undefined;
  const getStaticIsAChildren = (parentRaw: string): ReadonlySet<string> => {
    if (staticIsAChildren === undefined) {
      staticIsAChildren = new Map();
      for (const [child, parents] of kb.directParentsByConcept) {
        for (const p of parents) addSetEntry(staticIsAChildren, p, child);
      }
    }
    return staticIsAChildren.get(parentRaw) ?? EMPTY_SET;
  };
  const forward = (rel: OverlayRelationName, sourceKey: string): ReadonlySet<string> => {
    const dyn = overlay.tables.get(rel)?.forward.get(sourceKey) ?? EMPTY_SET;
    if (!isLiteralKey(sourceKey)) return dyn;
    const raw = rawLiteralOf(sourceKey);
    return unionSets(liftSet(rel === "is_a" ? (kb.directParentsByConcept.get(raw) ?? EMPTY_SET) : kb.relations.directEdges(rel, raw)), dyn);
  };
  const reverse = (rel: OverlayRelationName, targetKey: string): ReadonlySet<string> => {
    const dyn = overlay.tables.get(rel)?.reverse.get(targetKey) ?? EMPTY_SET;
    if (!isLiteralKey(targetKey)) return dyn;
    const raw = rawLiteralOf(targetKey);
    return unionSets(liftSet(rel === "is_a" ? getStaticIsAChildren(raw) : kb.relations.reverseEdges(rel, raw)), dyn);
  };
  const sources = (rel: OverlayRelationName): ReadonlySet<string> => {
    const result = new Set<string>();
    const staticKeys = rel === "is_a" ? kb.directParentsByConcept.keys() : kb.relations.sourcesOf(rel);
    for (const src of staticKeys) result.add(`${LIT_PREFIX}${src}`);
    for (const key of overlay.tables.get(rel)?.forward.keys() ?? []) result.add(key);
    return result;
  };
  const directMeta = (rel: ClosedBinaryRelationName, src: string, dst: string): DynamicEdgeMeta | undefined => {
    if (isLiteralKey(src) && isLiteralKey(dst)) {
      const staticId = kb.relations.directFactId(rel, rawLiteralOf(src), rawLiteralOf(dst));
      if (staticId !== undefined) return { sourceKind: "fact", sourceId: staticId, layer: "l1_global", evidenceGrade: "promoted", isCanonical: true };
    }
    return overlay.tables.get(rel)?.meta.get(edgeKey(src, dst));
  };
  const isExplicitFalse = (rel: OverlayRelationName, a: string, b: string): boolean => overlay.explicitFalse.get(rel)?.has(edgeKey(a, b)) ?? false;
  const isSubtype = (child: string, anc: string): boolean =>
    child === anc || (!overlay.hasDynamicRelation("is_a")
      ? isLiteralKey(child) && isLiteralKey(anc) && kb.isSubtypeOf(rawLiteralOf(child), rawLiteralOf(anc))
      : bfsReach(child, (n) => forward("is_a", n), false, undefined).has(anc));
  const equivalenceClass = (term: string): ReadonlySet<string> =>
    !overlay.hasDynamicRelation("equivalent_to")
      ? (isLiteralKey(term) ? liftSet(kb.relations.equivalenceClassOf(rawLiteralOf(term))) : new Set([term]))
      : bfsReach(term, (n) => forward("equivalent_to", n), true, undefined);
  const noDynHierarchy = !overlay.hasDynamicRelation("is_a") && !overlay.hasDynamicRelation("subset_of") && !overlay.hasDynamicRelation("disjoint_with");
  const parents = (k: string): ReadonlySet<string> => unionSets(forward("is_a", k), forward("subset_of", k));
  const children = (k: string): ReadonlySet<string> => unionSets(reverse("is_a", k), reverse("subset_of", k));

  const areDisjoint = (a: string, b: string): { readonly disjoint: boolean; readonly witness?: readonly [string, string] } => {
    if (a === b) return { disjoint: false };
    if (noDynHierarchy) {
      if (!isLiteralKey(a) || !isLiteralKey(b)) return { disjoint: false };
      const res = kb.relations.areDisjoint(rawLiteralOf(a), rawLiteralOf(b));
      return res.disjoint && res.witness !== undefined ? { disjoint: true, witness: [`${LIT_PREFIX}${res.witness[0]}`, `${LIT_PREFIX}${res.witness[1]}`] } : { disjoint: false };
    }
    const supersA = bfsReach(a, parents, true, undefined);
    const supersB = bfsReach(b, parents, true, undefined);
    let bestA: string | undefined;
    let bestB: string | undefined;
    for (const ancA of supersA) {
      for (const ancB of forward("disjoint_with", ancA)) {
        if (!supersB.has(ancB)) continue;
        if (bestA === undefined || bestB === undefined || compareCodeUnits(ancA, bestA) < 0 || (ancA === bestA && compareCodeUnits(ancB, bestB) < 0)) {
          bestA = ancA;
          bestB = ancB;
        }
      }
    }
    return bestA !== undefined && bestB !== undefined ? { disjoint: true, witness: [bestA, bestB] } : { disjoint: false };
  };
  const disjointPartners = (term: string): ReadonlySet<string> => {
    if (noDynHierarchy) return isLiteralKey(term) ? liftSet(kb.relations.reachableFrom("disjoint_with", rawLiteralOf(term))) : EMPTY_SET;
    const out = new Set<string>();
    for (const anc of bfsReach(term, parents, true, undefined)) {
      for (const partner of forward("disjoint_with", anc)) {
        for (const desc of bfsReach(partner, children, true, undefined)) if (desc !== term) out.add(desc);
      }
    }
    return out;
  };
  const reachable = (rel: ClosedBinaryRelationName, src: string, maxDepth: number): ReadonlySet<string> => {
    if (!overlay.hasAnyPositiveDynamic) {
      return isLiteralKey(src) ? liftSet(kb.relations.reachableFrom(rel, rawLiteralOf(src), maxDepth)) : (rel === "subset_of" || rel === "equivalent_to" ? new Set([src]) : EMPTY_SET);
    }
    if (SIMPLE_TRANSITIVE_IRREFLEXIVE.has(rel)) return bfsReach(src, (n) => forward(rel, n), false, maxDepth);
    if (rel === "subset_of") return bfsReach(src, (n) => forward("subset_of", n), true, maxDepth);
    if (rel === "equivalent_to") return equivalenceClass(src);
    if (rel === "enables") return bfsTwoPhase(src, (n) => forward("causes", n), (n) => forward("enables", n), (n) => forward("enables", n), maxDepth);
    if (rel === "prevents") return bfsTwoPhase(src, (n) => forward("causes", n), (n) => forward("prevents", n), (n) => reverse("requires", n), maxDepth);
    if (rel === "member_of") {
      if (maxDepth <= 0) return EMPTY_SET;
      const reached = new Set<string>();
      for (const ds of forward("member_of", src)) for (const sup of bfsReach(ds, (n) => forward("subset_of", n), true, maxDepth - 1)) reached.add(sup);
      return reached;
    }
    return rel === "disjoint_with" ? disjointPartners(src) : forward(rel, src);
  };
  const reaching = (rel: ClosedBinaryRelationName, dst: string, maxDepth: number): ReadonlySet<string> => {
    if (!overlay.hasAnyPositiveDynamic) {
      return isLiteralKey(dst) ? liftSet(kb.relations.reachingTo(rel, rawLiteralOf(dst), maxDepth)) : (rel === "subset_of" || rel === "equivalent_to" ? new Set([dst]) : EMPTY_SET);
    }
    if (SIMPLE_TRANSITIVE_IRREFLEXIVE.has(rel)) return bfsReach(dst, (n) => reverse(rel, n), false, maxDepth);
    if (rel === "subset_of") return bfsReach(dst, (n) => reverse("subset_of", n), true, maxDepth);
    if (rel === "equivalent_to") return equivalenceClass(dst);
    if (rel === "enables") return bfsTwoPhase(dst, (n) => reverse("enables", n), (n) => reverse("enables", n), (n) => reverse("causes", n), maxDepth);
    if (rel === "prevents") return bfsTwoPhase(dst, (n) => forward("requires", n), (n) => reverse("prevents", n), (n) => reverse("causes", n), maxDepth);
    if (rel === "member_of") {
      if (maxDepth <= 0) return EMPTY_SET;
      const members = new Set<string>();
      for (const sub of bfsReach(dst, (n) => reverse("subset_of", n), true, maxDepth - 1)) for (const m of reverse("member_of", sub)) members.add(m);
      return members;
    }
    return rel === "disjoint_with" ? disjointPartners(dst) : reverse(rel, dst);
  };
  return { forward, reverse, sources, directMeta, isExplicitFalse, reachable, reaching, equivalenceClass, isSubtype, areDisjoint, disjointPartners };
}

function buildAssertion(predicate: string, arg0Key: string, arg1Key: string, truth: TruthValue, sourceId: string, meta?: { readonly sourceKind: "fact" | "observation"; readonly layer?: KnowledgeLayer; readonly evidenceGrade: EvidenceGrade }): BuiltinAssertion {
  const groundedAtom: FactAtom = { predicate, args: [decodeKeyToTerm(arg0Key), decodeKeyToTerm(arg1Key)] };
  const derivationStep: DerivationStep = meta?.sourceKind === "observation"
    ? { id: `drv_${sourceId}`, kind: "observation", sourceId, atom: groundedAtom, truth, evidenceGrade: meta.evidenceGrade }
    : { id: `drv_${sourceId}`, kind: "fact", sourceId, atom: groundedAtom, truth, layer: meta?.layer ?? "l1_global", evidenceGrade: meta?.evidenceGrade ?? "promoted" };
  return { id: sourceId, atom: groundedAtom, truth, derivationStep };
}

function emitPositive(out: BuiltinAssertion[], emitted: Set<string>, graph: MergedGraph, pred: string, rel: ClosedBinaryRelationName, q0: string, q1: string, src: string, dst: string): void {
  const dedupe = `${q0}\0${q1}`;
  if (emitted.has(dedupe)) return;
  emitted.add(dedupe);
  const meta = graph.directMeta(rel, src, dst);
  const sourceId = meta?.sourceId ?? `relation:${pred}:${displayLabel(q0)}:${displayLabel(q1)}`;
  out.push(buildAssertion(pred, q0, q1, "true", sourceId, meta !== undefined ? { sourceKind: meta.sourceKind, ...(meta.layer !== undefined ? { layer: meta.layer } : {}), evidenceGrade: meta.evidenceGrade } : undefined));
}

function resolveStrictPartialOrder(pred: string, rel: "part_of" | "inside" | "precedes", swap: boolean, a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const srcKey = swap ? a1 : a0;
  const dstKey = swap ? a0 : a1;
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  const push = (s: string, d: string): void => emitPositive(out, emitted, g, pred, rel, swap ? d : s, swap ? s : d, s, d);
  const valid = (s: string, d: string): boolean => s !== d && !g.isExplicitFalse(rel, s, d) && !g.reachable(rel, d, TRANSITIVE_MAX_DEPTH).has(s);
  if (srcKey !== undefined && dstKey !== undefined) {
    if (srcKey === dstKey) return [buildAssertion(pred, srcKey, dstKey, "false", `axiom:irreflexive:${pred}:${displayLabel(srcKey)}`)];
    if (g.isExplicitFalse(rel, srcKey, dstKey)) return [buildAssertion(pred, a0!, a1!, "false", `relation:${pred}:${displayLabel(a0!)}:${displayLabel(a1!)}:false`)];
    const fwd = g.reachable(rel, srcKey, TRANSITIVE_MAX_DEPTH).has(dstKey);
    const rev = g.reachable(rel, dstKey, TRANSITIVE_MAX_DEPTH).has(srcKey);
    if (fwd && !rev) push(srcKey, dstKey);
    else if (!fwd && rev) out.push(buildAssertion(pred, a0!, a1!, "false", `axiom:antisymmetric:${pred}:${displayLabel(a0!)}:${displayLabel(a1!)}`));
    return out;
  }
  if (srcKey !== undefined) {
    for (const d of [...g.reachable(rel, srcKey, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (valid(srcKey, d)) push(srcKey, d);
    }
    return out;
  }
  if (dstKey !== undefined) {
    for (const s of [...g.reaching(rel, dstKey, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (valid(s, dstKey)) push(s, dstKey);
    }
    return out;
  }
  for (const s of [...g.sources(rel)].sort(compareCodeUnits)) {
    for (const d of [...g.reachable(rel, s, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (valid(s, d)) push(s, d);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

function resolveEquivalence(a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  const conflictOf = (a: string, b: string): string | undefined => {
    if (a === b) return undefined;
    const d = g.areDisjoint(a, b);
    if (d.disjoint && d.witness !== undefined) return disjointSourceId(d.witness);
    return g.forward("opposite_of", a).has(b) ? `axiom:opposite_of:${displayLabel(a)}:${displayLabel(b)}` : undefined;
  };
  const pushSelf = (k: string): void => { out.push(buildAssertion("equivalent_to", k, k, "true", `axiom:reflexive:equivalent_to:${displayLabel(k)}`)); };
  if (a0 !== undefined && a1 !== undefined) {
    if (a0 === a1) {
      pushSelf(a0);
      return out;
    }
    if (g.isExplicitFalse("equivalent_to", a0, a1)) return out;
    const same = g.equivalenceClass(a0).has(a1);
    const conflict = conflictOf(a0, a1);
    if (same && conflict === undefined) emitPositive(out, emitted, g, "equivalent_to", "equivalent_to", a0, a1, a0, a1);
    else if (!same && conflict !== undefined) out.push(buildAssertion("equivalent_to", a0, a1, "false", conflict));
    return out;
  }
  if (a0 !== undefined || a1 !== undefined) {
    const known = a0 ?? a1!;
    for (const m of [...g.equivalenceClass(known)].sort(compareCodeUnits)) {
      if (m === known) {
        pushSelf(known);
        continue;
      }
      if (g.isExplicitFalse("equivalent_to", known, m) || conflictOf(known, m) !== undefined) continue;
      const q0 = a0 !== undefined ? known : m;
      const q1 = a0 !== undefined ? m : known;
      emitPositive(out, emitted, g, "equivalent_to", "equivalent_to", q0, q1, q0, q1);
    }
    return out;
  }
  for (const a of [...g.sources("equivalent_to")].sort(compareCodeUnits)) {
    const comp = g.equivalenceClass(a);
    if (comp.size < 2) continue;
    for (const b of [...comp].sort(compareCodeUnits)) {
      if (b === a || g.isExplicitFalse("equivalent_to", a, b) || conflictOf(a, b) !== undefined) continue;
      emitPositive(out, emitted, g, "equivalent_to", "equivalent_to", a, b, a, b);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

function resolveDisjointWith(a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  const subOrEq = (a: string, b: string): boolean => g.isSubtype(a, b) || g.isSubtype(b, a) || g.equivalenceClass(a).has(b);
  const pushDisj = (q0: string, q1: string): void => {
    const k = `${q0}\0${q1}`;
    if (emitted.has(k)) return;
    emitted.add(k);
    const d = g.areDisjoint(q0, q1);
    out.push(buildAssertion("disjoint_with", q0, q1, "true", d.witness !== undefined ? disjointSourceId(d.witness) : `relation:disjoint_with:${displayLabel(q0)}:${displayLabel(q1)}`));
  };
  if (a0 !== undefined && a1 !== undefined) {
    if (a0 === a1) return [buildAssertion("disjoint_with", a0, a1, "false", `axiom:irreflexive:disjoint_with:${displayLabel(a0)}`)];
    if (g.isExplicitFalse("disjoint_with", a0, a1)) return out;
    const d = g.areDisjoint(a0, a1);
    const conflict = subOrEq(a0, a1);
    if (d.disjoint && !conflict && d.witness !== undefined) out.push(buildAssertion("disjoint_with", a0, a1, "true", disjointSourceId(d.witness)));
    else if (!d.disjoint && conflict) out.push(buildAssertion("disjoint_with", a0, a1, "false", `axiom:not_disjoint:${displayLabel(a0)}:${displayLabel(a1)}`));
    return out;
  }
  if (a0 !== undefined || a1 !== undefined) {
    const known = a0 ?? a1!;
    for (const p of [...g.disjointPartners(known)].sort(compareCodeUnits)) {
      if (p === known || g.isExplicitFalse("disjoint_with", known, p) || subOrEq(known, p)) continue;
      pushDisj(a0 !== undefined ? known : p, a0 !== undefined ? p : known);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
    return out;
  }
  for (const a of [...g.sources("disjoint_with")].sort(compareCodeUnits)) {
    for (const b of [...g.disjointPartners(a)].sort(compareCodeUnits)) {
      if (b === a || g.isExplicitFalse("disjoint_with", a, b) || subOrEq(a, b)) continue;
      pushDisj(a, b);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

function resolveSymmetricDirect(rel: "opposite_of" | "antonym_of", a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  if (a0 !== undefined && a1 !== undefined) {
    if (a0 === a1) return [buildAssertion(rel, a0, a1, "false", `axiom:irreflexive:${rel}:${displayLabel(a0)}`)];
    if (g.isExplicitFalse(rel, a0, a1)) return out;
    const has = g.forward(rel, a0).has(a1);
    const eq = g.equivalenceClass(a0).has(a1);
    if (has && !eq) emitPositive(out, emitted, g, rel, rel, a0, a1, a0, a1);
    else if (!has && eq) out.push(buildAssertion(rel, a0, a1, "false", `axiom:equivalent_not_opposite:${displayLabel(a0)}:${displayLabel(a1)}`));
    return out;
  }
  if (a0 !== undefined || a1 !== undefined) {
    const known = a0 ?? a1!;
    for (const nb of [...g.forward(rel, known)].sort(compareCodeUnits)) {
      if (nb === known || g.isExplicitFalse(rel, known, nb) || g.equivalenceClass(known).has(nb)) continue;
      emitPositive(out, emitted, g, rel, rel, a0 !== undefined ? known : nb, a0 !== undefined ? nb : known, a0 !== undefined ? known : nb, a0 !== undefined ? nb : known);
    }
    return out;
  }
  for (const a of [...g.sources(rel)].sort(compareCodeUnits)) {
    for (const b of [...g.forward(rel, a)].sort(compareCodeUnits)) {
      if (b === a || g.isExplicitFalse(rel, a, b) || g.equivalenceClass(a).has(b)) continue;
      emitPositive(out, emitted, g, rel, rel, a, b, a, b);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

function resolvePositiveTransitive(rel: "depends_on" | "requires" | "causes" | "enables" | "prevents", maxDepth: number, a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  const push = (s: string, d: string): void => emitPositive(out, emitted, g, rel, rel, s, d, s, d);
  if (a0 !== undefined && a1 !== undefined) {
    if (a0 !== a1 && !g.isExplicitFalse(rel, a0, a1) && g.reachable(rel, a0, maxDepth).has(a1)) push(a0, a1);
    return out;
  }
  if (a0 !== undefined) {
    for (const d of [...g.reachable(rel, a0, maxDepth)].sort(compareCodeUnits)) {
      if (d !== a0 && !g.isExplicitFalse(rel, a0, d)) push(a0, d);
    }
    return out;
  }
  if (a1 !== undefined) {
    for (const s of [...g.reaching(rel, a1, maxDepth)].sort(compareCodeUnits)) {
      if (s !== a1 && !g.isExplicitFalse(rel, s, a1)) push(s, a1);
    }
    return out;
  }
  const srcs = new Set<string>(g.sources(rel));
  if (rel === "enables" || rel === "prevents") for (const cs of g.sources("causes")) srcs.add(cs);
  for (const s of [...srcs].sort(compareCodeUnits)) {
    for (const d of [...g.reachable(rel, s, maxDepth)].sort(compareCodeUnits)) {
      if (d !== s && !g.isExplicitFalse(rel, s, d)) push(s, d);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

function resolveSubsetOf(a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  const pushSelf = (k: string): void => { out.push(buildAssertion("subset_of", k, k, "true", `axiom:reflexive:subset_of:${displayLabel(k)}`)); };
  if (a0 !== undefined && a1 !== undefined) {
    if (a0 === a1) {
      pushSelf(a0);
      return out;
    }
    if (g.isExplicitFalse("subset_of", a0, a1)) return out;
    const reach = g.reachable("subset_of", a0, TRANSITIVE_MAX_DEPTH).has(a1);
    const d = g.areDisjoint(a0, a1);
    if (reach && !d.disjoint) emitPositive(out, emitted, g, "subset_of", "subset_of", a0, a1, a0, a1);
    else if (!reach && d.disjoint && d.witness !== undefined) out.push(buildAssertion("subset_of", a0, a1, "false", disjointSourceId(d.witness)));
    return out;
  }
  if (a0 !== undefined) {
    for (const sup of [...g.reachable("subset_of", a0, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (sup === a0) pushSelf(a0);
      else if (!g.isExplicitFalse("subset_of", a0, sup) && !g.areDisjoint(a0, sup).disjoint) emitPositive(out, emitted, g, "subset_of", "subset_of", a0, sup, a0, sup);
    }
    return out;
  }
  if (a1 !== undefined) {
    for (const sub of [...g.reaching("subset_of", a1, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (sub === a1) pushSelf(a1);
      else if (!g.isExplicitFalse("subset_of", sub, a1) && !g.areDisjoint(sub, a1).disjoint) emitPositive(out, emitted, g, "subset_of", "subset_of", sub, a1, sub, a1);
    }
    return out;
  }
  for (const sub of [...g.sources("subset_of")].sort(compareCodeUnits)) {
    for (const sup of [...g.reachable("subset_of", sub, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (sup !== sub && !g.isExplicitFalse("subset_of", sub, sup) && !g.areDisjoint(sub, sup).disjoint) emitPositive(out, emitted, g, "subset_of", "subset_of", sub, sup, sub, sup);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

function findDisjointMemberSet(memberKey: string, targetSetKey: string, g: MergedGraph): string | undefined {
  let smallest: string | undefined;
  for (const ds of g.forward("member_of", memberKey)) {
    if (g.areDisjoint(ds, targetSetKey).disjoint && (smallest === undefined || compareCodeUnits(ds, smallest) < 0)) smallest = ds;
  }
  return smallest;
}

function resolveMemberOf(a0: string | undefined, a1: string | undefined, g: MergedGraph): readonly BuiltinAssertion[] {
  const out: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  const allowed = (m: string, s: string): boolean => !g.isExplicitFalse("member_of", m, s) && findDisjointMemberSet(m, s, g) === undefined;
  if (a0 !== undefined && a1 !== undefined) {
    if (g.isExplicitFalse("member_of", a0, a1)) return out;
    const isMember = g.reachable("member_of", a0, TRANSITIVE_MAX_DEPTH).has(a1);
    const disjointSet = findDisjointMemberSet(a0, a1, g);
    if (isMember && disjointSet === undefined) emitPositive(out, emitted, g, "member_of", "member_of", a0, a1, a0, a1);
    else if (!isMember && disjointSet !== undefined) out.push(buildAssertion("member_of", a0, a1, "false", `axiom:set_disjoint:${displayLabel(disjointSet)}:${displayLabel(a1)}`));
    return out;
  }
  if (a0 !== undefined) {
    for (const s of [...g.reachable("member_of", a0, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (allowed(a0, s)) emitPositive(out, emitted, g, "member_of", "member_of", a0, s, a0, s);
    }
    return out;
  }
  if (a1 !== undefined) {
    for (const m of [...g.reaching("member_of", a1, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (allowed(m, a1)) emitPositive(out, emitted, g, "member_of", "member_of", m, a1, m, a1);
    }
    return out;
  }
  for (const m of [...g.sources("member_of")].sort(compareCodeUnits)) {
    for (const s of [...g.reachable("member_of", m, TRANSITIVE_MAX_DEPTH)].sort(compareCodeUnits)) {
      if (allowed(m, s)) emitPositive(out, emitted, g, "member_of", "member_of", m, s, m, s);
      if (out.length >= MAX_ENUMERATED_PAIRS) return out;
    }
  }
  return out;
}

/**
 * Resolves the 14 canonical binary relational built-ins, inverse aliases `contains` and
 * `follows`, and working-memory node hierarchy built-in `ancestor_of(nodeId, ancId)` by
 * reusing a cached `MergedGraph` over static `context.kb.relations` and dynamic edges.
 * Negative assertions are range-restricted to ground pairs.
 */
export function resolveRelationalBuiltin(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  if (!RELATIONAL_PREDICATE_NAMES.has(atom.predicate) || atom.args.length !== 2) return [];
  if (atom.predicate === "ancestor_of") return resolveAncestorOf(atom, context.workingMemory);
  const [term0, term1] = atom.args;
  if (term0 === undefined || term1 === undefined) return [];
  const a0 = term0.kind === "variable" ? undefined : encodeTermKey(term0);
  const a1 = term1.kind === "variable" ? undefined : encodeTermKey(term1);
  if ((term0.kind !== "variable" && a0 === undefined) || (term1.kind !== "variable" && a1 === undefined)) return [];

  const g = getMergedGraph(context);
  switch (atom.predicate) {
    case "part_of": return resolveStrictPartialOrder("part_of", "part_of", false, a0, a1, g);
    case "contains": return resolveStrictPartialOrder("contains", "part_of", true, a0, a1, g);
    case "inside": return resolveStrictPartialOrder("inside", "inside", false, a0, a1, g);
    case "precedes": return resolveStrictPartialOrder("precedes", "precedes", false, a0, a1, g);
    case "follows": return resolveStrictPartialOrder("follows", "precedes", true, a0, a1, g);
    case "equivalent_to": return resolveEquivalence(a0, a1, g);
    case "disjoint_with": return resolveDisjointWith(a0, a1, g);
    case "opposite_of": return resolveSymmetricDirect("opposite_of", a0, a1, g);
    case "antonym_of": return resolveSymmetricDirect("antonym_of", a0, a1, g);
    case "depends_on": return resolvePositiveTransitive("depends_on", TRANSITIVE_MAX_DEPTH, a0, a1, g);
    case "requires": return resolvePositiveTransitive("requires", TRANSITIVE_MAX_DEPTH, a0, a1, g);
    case "causes": return resolvePositiveTransitive("causes", CAUSAL_MAX_DEPTH, a0, a1, g);
    case "enables": return resolvePositiveTransitive("enables", CAUSAL_MAX_DEPTH, a0, a1, g);
    case "prevents": return resolvePositiveTransitive("prevents", CAUSAL_MAX_DEPTH, a0, a1, g);
    case "subset_of": return resolveSubsetOf(a0, a1, g);
    case "member_of": return resolveMemberOf(a0, a1, g);
    default: return [];
  }
}

/**
 * Emits K3 `"false"` mutual-exclusion evidence for ground `is_a(x, B)` queries when `x !== B`,
 * `x` is not a subtype of `B`, and ancestors of `x` and `B` (along `is_a` / `subset_of`) are
 * directly `disjoint_with` each other. Never emits negative assertions for unbound variables.
 */
export function resolveDisjointExclusionForIsA(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  if (atom.predicate !== "is_a" || atom.args.length !== 2) return [];
  const [term0, term1] = atom.args;
  if (term0 === undefined || term1 === undefined || term0.kind === "variable" || term1.kind === "variable") return [];
  const k0 = encodeTermKey(term0);
  const k1 = encodeTermKey(term1);
  if (k0 === undefined || k1 === undefined || k0 === k1) return [];
  const g = getMergedGraph(context);
  if (g.isSubtype(k0, k1)) return [];
  const d = g.areDisjoint(k0, k1);
  return d.disjoint && d.witness !== undefined ? [buildAssertion("is_a", k0, k1, "false", disjointSourceId(d.witness))] : [];
}
