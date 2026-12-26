import type { KnowledgeFact } from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "./ranking.ts";

/** Canonical binary relational predicates indexed with lazy, cycle-safe closures. */
export type ClosedBinaryRelationName =
  | "part_of"
  | "inside"
  | "equivalent_to"
  | "disjoint_with"
  | "opposite_of"
  | "antonym_of"
  | "precedes"
  | "depends_on"
  | "requires"
  | "causes"
  | "enables"
  | "prevents"
  | "subset_of"
  | "member_of";

/** Result of checking inherited disjointness between two concepts. */
export type DisjointnessResult = {
  readonly disjoint: boolean;
  readonly witness?: readonly [string, string];
};

/** Lazy, cycle-safe relational adjacency and closure index attached to a compiled KB. */
export type RelationClosureIndex = {
  /** Direct edges from static KB facts (canonicalized with inverse and sub-relation folds). */
  readonly directEdges: (relation: ClosedBinaryRelationName, source: string) => ReadonlySet<string>;
  readonly reverseEdges: (relation: ClosedBinaryRelationName, target: string) => ReadonlySet<string>;
  readonly sourcesOf: (relation: ClosedBinaryRelationName) => ReadonlySet<string>;
  readonly targetsOf: (relation: ClosedBinaryRelationName) => ReadonlySet<string>;
  readonly directFactId: (
    relation: ClosedBinaryRelationName,
    source: string,
    target: string
  ) => string | undefined;
  /** Cycle-safe lazy transitive reachability (excludes self unless reflexive relation). */
  readonly reachableFrom: (
    relation: ClosedBinaryRelationName,
    source: string,
    maxDepth?: number
  ) => ReadonlySet<string>;
  readonly reachingTo: (
    relation: ClosedBinaryRelationName,
    target: string,
    maxDepth?: number
  ) => ReadonlySet<string>;
  /** Equivalence class lookup (reflexive, symmetric, transitive connected component). */
  readonly equivalenceClassOf: (term: string) => ReadonlySet<string>;
  /** Inherited disjointness check: true iff some ancestor(a) and ancestor(b) are directly disjoint. */
  readonly areDisjoint: (a: string, b: string) => DisjointnessResult;
};

/** Set of all 14 canonical closed binary relation predicate names. */
export const CLOSED_BINARY_RELATION_NAMES: ReadonlySet<ClosedBinaryRelationName> = new Set<ClosedBinaryRelationName>([
  "part_of",
  "inside",
  "equivalent_to",
  "disjoint_with",
  "opposite_of",
  "antonym_of",
  "precedes",
  "depends_on",
  "requires",
  "causes",
  "enables",
  "prevents",
  "subset_of",
  "member_of"
]);

/** Set of all 17 relational and node-hierarchy predicate names handled by closures and built-ins (including inverse aliases and `ancestor_of`). */
export const RELATIONAL_PREDICATE_NAMES: ReadonlySet<string> = new Set<string>([
  ...CLOSED_BINARY_RELATION_NAMES,
  "contains",
  "follows",
  "ancestor_of"
]);

const EMPTY_SET: ReadonlySet<string> = Object.freeze(new Set<string>());

const SIMPLE_TRANSITIVE_IRREFLEXIVE: ReadonlySet<ClosedBinaryRelationName> = new Set([
  "part_of",
  "inside",
  "precedes",
  "depends_on",
  "requires",
  "causes"
]);

type MutableAdjacency = {
  readonly forward: Map<string, Set<string>>;
  readonly reverse: Map<string, Set<string>>;
  readonly factIds: Map<string, string>;
  readonly canonicalEdgeKeys: Set<string>;
};

function createMutableAdjacency(): MutableAdjacency {
  return {
    forward: new Map<string, Set<string>>(),
    reverse: new Map<string, Set<string>>(),
    factIds: new Map<string, string>(),
    canonicalEdgeKeys: new Set<string>()
  };
}

function pairKey(source: string, target: string): string {
  return `${source}\0${target}`;
}

function addAdjacencyEdge(
  adj: MutableAdjacency,
  source: string,
  target: string,
  factId: string,
  isCanonical: boolean
): void {
  let out = adj.forward.get(source);
  if (out === undefined) {
    out = new Set<string>();
    adj.forward.set(source, out);
  }
  out.add(target);

  let incoming = adj.reverse.get(target);
  if (incoming === undefined) {
    incoming = new Set<string>();
    adj.reverse.set(target, incoming);
  }
  incoming.add(source);

  const key = pairKey(source, target);
  const existingId = adj.factIds.get(key);
  if (existingId === undefined) {
    adj.factIds.set(key, factId);
    if (isCanonical) adj.canonicalEdgeKeys.add(key);
    return;
  }

  const existingIsCanonical = adj.canonicalEdgeKeys.has(key);
  if (isCanonical && !existingIsCanonical) {
    adj.factIds.set(key, factId);
    adj.canonicalEdgeKeys.add(key);
  } else if (isCanonical === existingIsCanonical && compareCodeUnits(factId, existingId) < 0) {
    adj.factIds.set(key, factId);
  }
}

function literalStringArg(fact: KnowledgeFact, index: number): string | undefined {
  const term = fact.args[index];
  return term?.kind === "literal" && typeof term.value === "string" ? term.value : undefined;
}

function normalizeDepth(maxDepth: number | undefined): number | undefined {
  if (maxDepth === undefined) return undefined;
  if (!Number.isFinite(maxDepth)) return undefined;
  return Math.floor(maxDepth);
}

export function bfsReach(
  start: string,
  neighborsOf: (node: string) => ReadonlySet<string>,
  includeSelf: boolean,
  maxDepth: number | undefined
): ReadonlySet<string> {
  if (maxDepth !== undefined) {
    if (maxDepth < 0) return EMPTY_SET;
    if (maxDepth === 0) return includeSelf ? new Set<string>([start]) : EMPTY_SET;
  }

  const visited = new Set<string>([start]);
  const reached = new Set<string>();
  if (includeSelf) reached.add(start);

  let frontier: string[] = [start];
  let depth = 0;

  while (frontier.length > 0) {
    if (maxDepth !== undefined && depth >= maxDepth) break;
    const nextFrontier: string[] = [];
    for (const current of frontier) {
      for (const next of neighborsOf(current)) {
        if (visited.has(next)) continue;
        visited.add(next);
        reached.add(next);
        nextFrontier.push(next);
      }
    }
    frontier = nextFrontier;
    depth += 1;
  }

  return reached;
}

export function bfsTwoPhase(
  start: string,
  phase0Same: (node: string) => ReadonlySet<string>,
  phase0To1: (node: string) => ReadonlySet<string>,
  phase1Same: (node: string) => ReadonlySet<string>,
  maxDepth: number | undefined
): ReadonlySet<string> {
  if (maxDepth !== undefined && maxDepth <= 0) return EMPTY_SET;

  const visited0 = new Set<string>([start]);
  const visited1 = new Set<string>();
  const reached = new Set<string>();

  type QueueState = readonly [string, 0 | 1];
  let frontier: QueueState[] = [[start, 0]];
  let depth = 0;

  while (frontier.length > 0) {
    if (maxDepth !== undefined && depth >= maxDepth) break;
    const nextFrontier: QueueState[] = [];
    for (const [node, phase] of frontier) {
      if (phase === 0) {
        for (const next of phase0Same(node)) {
          if (visited0.has(next)) continue;
          visited0.add(next);
          nextFrontier.push([next, 0]);
        }
        for (const next of phase0To1(node)) {
          if (next !== start) reached.add(next);
          if (visited1.has(next)) continue;
          visited1.add(next);
          nextFrontier.push([next, 1]);
        }
      } else {
        for (const next of phase1Same(node)) {
          if (next !== start) reached.add(next);
          if (visited1.has(next)) continue;
          visited1.add(next);
          nextFrontier.push([next, 1]);
        }
      }
    }
    frontier = nextFrontier;
    depth += 1;
  }

  return reached;
}

function createMemoizedBfs(
  compute: (node: string) => ReadonlySet<string>
): (node: string) => ReadonlySet<string> {
  const memo = new Map<string, ReadonlySet<string>>();
  return (node: string): ReadonlySet<string> => {
    const cached = memo.get(node);
    if (cached !== undefined) return cached;
    const computed = compute(node);
    memo.set(node, computed);
    return computed;
  };
}

/**
 * Builds a lazy, cycle-safe relational adjacency and closure index over static KB facts
 * and the KB's direct `is_a` parent edges.
 * Only positive (`truth !== "false" && truth !== "unknown"`) 2-argument string-literal facts
 * are indexed; canonicalization folds handle `contains -> part_of`, `follows -> precedes`,
 * `antonym_of -> opposite_of`, and `requires -> depends_on`.
 */
export function buildRelationClosureIndex(
  facts: readonly KnowledgeFact[],
  directIsAParents: ReadonlyMap<string, ReadonlySet<string>>,
  directIsAChildren?: ReadonlyMap<string, ReadonlySet<string>>
): RelationClosureIndex {
  const tables = new Map<ClosedBinaryRelationName, MutableAdjacency>();
  for (const name of CLOSED_BINARY_RELATION_NAMES) {
    tables.set(name, createMutableAdjacency());
  }

  const getTable = (name: ClosedBinaryRelationName): MutableAdjacency => {
    const table = tables.get(name);
    if (table === undefined) {
      throw new Error(`relation_closures.unknown_relation:${name}`);
    }
    return table;
  };

  for (const fact of facts) {
    if ((fact.truth ?? "true") !== "true") continue;
    if (fact.args.length !== 2) continue;
    const a = literalStringArg(fact, 0);
    const b = literalStringArg(fact, 1);
    if (a === undefined || b === undefined) continue;

    switch (fact.predicate) {
      case "part_of":
        if (a !== b) addAdjacencyEdge(getTable("part_of"), a, b, fact.id, true);
        break;
      case "contains":
        if (a !== b) addAdjacencyEdge(getTable("part_of"), b, a, fact.id, false);
        break;
      case "inside":
        if (a !== b) addAdjacencyEdge(getTable("inside"), a, b, fact.id, true);
        break;
      case "equivalent_to":
        if (a !== b) {
          addAdjacencyEdge(getTable("equivalent_to"), a, b, fact.id, true);
          addAdjacencyEdge(getTable("equivalent_to"), b, a, fact.id, true);
        }
        break;
      case "disjoint_with":
        if (a !== b) {
          addAdjacencyEdge(getTable("disjoint_with"), a, b, fact.id, true);
          addAdjacencyEdge(getTable("disjoint_with"), b, a, fact.id, true);
        }
        break;
      case "opposite_of":
        if (a !== b) {
          addAdjacencyEdge(getTable("opposite_of"), a, b, fact.id, true);
          addAdjacencyEdge(getTable("opposite_of"), b, a, fact.id, true);
        }
        break;
      case "antonym_of":
        if (a !== b) {
          addAdjacencyEdge(getTable("antonym_of"), a, b, fact.id, true);
          addAdjacencyEdge(getTable("antonym_of"), b, a, fact.id, true);
          addAdjacencyEdge(getTable("opposite_of"), a, b, fact.id, false);
          addAdjacencyEdge(getTable("opposite_of"), b, a, fact.id, false);
        }
        break;
      case "precedes":
        if (a !== b) addAdjacencyEdge(getTable("precedes"), a, b, fact.id, true);
        break;
      case "follows":
        if (a !== b) addAdjacencyEdge(getTable("precedes"), b, a, fact.id, false);
        break;
      case "depends_on":
        if (a !== b) addAdjacencyEdge(getTable("depends_on"), a, b, fact.id, true);
        break;
      case "requires":
        if (a !== b) {
          addAdjacencyEdge(getTable("requires"), a, b, fact.id, true);
          addAdjacencyEdge(getTable("depends_on"), a, b, fact.id, false);
        }
        break;
      case "causes":
        if (a !== b) addAdjacencyEdge(getTable("causes"), a, b, fact.id, true);
        break;
      case "enables":
        if (a !== b) addAdjacencyEdge(getTable("enables"), a, b, fact.id, true);
        break;
      case "prevents":
        if (a !== b) addAdjacencyEdge(getTable("prevents"), a, b, fact.id, true);
        break;
      case "subset_of":
        if (a !== b) addAdjacencyEdge(getTable("subset_of"), a, b, fact.id, true);
        break;
      case "member_of":
        addAdjacencyEdge(getTable("member_of"), a, b, fact.id, true);
        break;
      default:
        break;
    }
  }

  let cachedIsAChildren = directIsAChildren;
  const getIsAChildren = (parent: string): ReadonlySet<string> => {
    if (cachedIsAChildren === undefined) {
      const built = new Map<string, Set<string>>();
      for (const [child, parents] of directIsAParents) {
        for (const p of parents) {
          let list = built.get(p);
          if (list === undefined) {
            list = new Set<string>();
            built.set(p, list);
          }
          list.add(child);
        }
      }
      cachedIsAChildren = built;
    }
    return cachedIsAChildren.get(parent) ?? EMPTY_SET;
  };

  const directEdges = (relation: ClosedBinaryRelationName, source: string): ReadonlySet<string> =>
    tables.get(relation)?.forward.get(source) ?? EMPTY_SET;

  const reverseEdges = (relation: ClosedBinaryRelationName, target: string): ReadonlySet<string> =>
    tables.get(relation)?.reverse.get(target) ?? EMPTY_SET;

  const sourcesCache = new Map<ClosedBinaryRelationName, ReadonlySet<string>>();
  const targetsCache = new Map<ClosedBinaryRelationName, ReadonlySet<string>>();

  const sourcesOf = (relation: ClosedBinaryRelationName): ReadonlySet<string> => {
    const cached = sourcesCache.get(relation);
    if (cached !== undefined) return cached;
    const keys = new Set<string>(tables.get(relation)?.forward.keys() ?? []);
    sourcesCache.set(relation, keys);
    return keys;
  };

  const targetsOf = (relation: ClosedBinaryRelationName): ReadonlySet<string> => {
    const cached = targetsCache.get(relation);
    if (cached !== undefined) return cached;
    const keys = new Set<string>(tables.get(relation)?.reverse.keys() ?? []);
    targetsCache.set(relation, keys);
    return keys;
  };

  const directFactId = (
    relation: ClosedBinaryRelationName,
    source: string,
    target: string
  ): string | undefined => tables.get(relation)?.factIds.get(pairKey(source, target));

  const hierarchyParents = (node: string): ReadonlySet<string> => {
    const isAParents = directIsAParents.get(node);
    const subsetParents = directEdges("subset_of", node);
    if (isAParents === undefined || isAParents.size === 0) return subsetParents;
    if (subsetParents.size === 0) return isAParents;
    const combined = new Set<string>(isAParents);
    for (const next of subsetParents) combined.add(next);
    return combined;
  };

  const hierarchyChildren = (node: string): ReadonlySet<string> => {
    const isAChildren = getIsAChildren(node);
    const subsetChildren = reverseEdges("subset_of", node);
    if (isAChildren.size === 0) return subsetChildren;
    if (subsetChildren.size === 0) return isAChildren;
    const combined = new Set<string>(isAChildren);
    for (const next of subsetChildren) combined.add(next);
    return combined;
  };

  const superHierarchyOf = createMemoizedBfs((node) => bfsReach(node, hierarchyParents, true, undefined));
  const subHierarchyOf = createMemoizedBfs((node) => bfsReach(node, hierarchyChildren, true, undefined));

  const equivalenceMemo = new Map<string, ReadonlySet<string>>();
  const equivalenceClassOf = (term: string): ReadonlySet<string> => {
    const cached = equivalenceMemo.get(term);
    if (cached !== undefined) return cached;
    const component = bfsReach(term, (node) => directEdges("equivalent_to", node), true, undefined);
    const frozen: ReadonlySet<string> = component;
    for (const member of component) {
      equivalenceMemo.set(member, frozen);
    }
    return frozen;
  };

  const unboundedReach = new Map<ClosedBinaryRelationName, (node: string) => ReadonlySet<string>>();
  const unboundedReverse = new Map<ClosedBinaryRelationName, (node: string) => ReadonlySet<string>>();

  const computeReachableFrom = (
    relation: ClosedBinaryRelationName,
    source: string,
    maxDepth: number | undefined
  ): ReadonlySet<string> => {
    if (SIMPLE_TRANSITIVE_IRREFLEXIVE.has(relation)) {
      return bfsReach(source, (node) => directEdges(relation, node), false, maxDepth);
    }
    if (relation === "subset_of") {
      return bfsReach(source, (node) => directEdges("subset_of", node), true, maxDepth);
    }
    if (relation === "equivalent_to") {
      if (maxDepth === undefined) return equivalenceClassOf(source);
      return bfsReach(source, (node) => directEdges("equivalent_to", node), true, maxDepth);
    }
    if (relation === "enables") {
      return bfsTwoPhase(
        source,
        (node) => directEdges("causes", node),
        (node) => directEdges("enables", node),
        (node) => directEdges("enables", node),
        maxDepth
      );
    }
    if (relation === "prevents") {
      return bfsTwoPhase(
        source,
        (node) => directEdges("causes", node),
        (node) => directEdges("prevents", node),
        (node) => reverseEdges("requires", node),
        maxDepth
      );
    }
    if (relation === "member_of") {
      if (maxDepth !== undefined && maxDepth <= 0) return EMPTY_SET;
      const remaining = maxDepth !== undefined ? maxDepth - 1 : undefined;
      const reached = new Set<string>();
      for (const directSet of directEdges("member_of", source)) {
        for (const superset of bfsReach(directSet, (node) => directEdges("subset_of", node), true, remaining)) {
          reached.add(superset);
        }
      }
      return reached;
    }
    if (relation === "disjoint_with") {
      const partners = new Set<string>();
      const supers = superHierarchyOf(source);
      for (const ancestor of supers) {
        for (const directPartner of directEdges("disjoint_with", ancestor)) {
          for (const descendant of subHierarchyOf(directPartner)) {
            if (descendant !== source) partners.add(descendant);
          }
        }
      }
      return partners;
    }
    // opposite_of, antonym_of: direct symmetric edges only.
    if (maxDepth !== undefined && maxDepth <= 0) return EMPTY_SET;
    return directEdges(relation, source);
  };

  const computeReachingTo = (
    relation: ClosedBinaryRelationName,
    target: string,
    maxDepth: number | undefined
  ): ReadonlySet<string> => {
    if (SIMPLE_TRANSITIVE_IRREFLEXIVE.has(relation)) {
      return bfsReach(target, (node) => reverseEdges(relation, node), false, maxDepth);
    }
    if (relation === "subset_of") {
      return bfsReach(target, (node) => reverseEdges("subset_of", node), true, maxDepth);
    }
    if (relation === "equivalent_to") {
      if (maxDepth === undefined) return equivalenceClassOf(target);
      return bfsReach(target, (node) => reverseEdges("equivalent_to", node), true, maxDepth);
    }
    if (relation === "enables") {
      return bfsTwoPhase(
        target,
        (node) => reverseEdges("enables", node),
        (node) => reverseEdges("enables", node),
        (node) => reverseEdges("causes", node),
        maxDepth
      );
    }
    if (relation === "prevents") {
      return bfsTwoPhase(
        target,
        (node) => directEdges("requires", node),
        (node) => reverseEdges("prevents", node),
        (node) => reverseEdges("causes", node),
        maxDepth
      );
    }
    if (relation === "member_of") {
      if (maxDepth !== undefined && maxDepth <= 0) return EMPTY_SET;
      const remaining = maxDepth !== undefined ? maxDepth - 1 : undefined;
      const members = new Set<string>();
      for (const subset of bfsReach(target, (node) => reverseEdges("subset_of", node), true, remaining)) {
        for (const member of reverseEdges("member_of", subset)) {
          members.add(member);
        }
      }
      return members;
    }
    if (relation === "disjoint_with") {
      return computeReachableFrom("disjoint_with", target, maxDepth);
    }
    if (maxDepth !== undefined && maxDepth <= 0) return EMPTY_SET;
    return reverseEdges(relation, target);
  };

  const reachableFrom = (
    relation: ClosedBinaryRelationName,
    source: string,
    maxDepth?: number
  ): ReadonlySet<string> => {
    const depth = normalizeDepth(maxDepth);
    if (depth === undefined) {
      let memoFn = unboundedReach.get(relation);
      if (memoFn === undefined) {
        memoFn = createMemoizedBfs((node) => computeReachableFrom(relation, node, undefined));
        unboundedReach.set(relation, memoFn);
      }
      return memoFn(source);
    }
    return computeReachableFrom(relation, source, depth);
  };

  const reachingTo = (
    relation: ClosedBinaryRelationName,
    target: string,
    maxDepth?: number
  ): ReadonlySet<string> => {
    const depth = normalizeDepth(maxDepth);
    if (depth === undefined) {
      let memoFn = unboundedReverse.get(relation);
      if (memoFn === undefined) {
        memoFn = createMemoizedBfs((node) => computeReachingTo(relation, node, undefined));
        unboundedReverse.set(relation, memoFn);
      }
      return memoFn(target);
    }
    return computeReachingTo(relation, target, depth);
  };

  const areDisjoint = (a: string, b: string): DisjointnessResult => {
    if (a === b) return { disjoint: false };
    const supersA = superHierarchyOf(a);
    const supersB = superHierarchyOf(b);

    let bestA: string | undefined;
    let bestB: string | undefined;

    for (const ancA of supersA) {
      const partners = directEdges("disjoint_with", ancA);
      if (partners.size === 0) continue;
      for (const ancB of partners) {
        if (!supersB.has(ancB)) continue;
        if (
          bestA === undefined ||
          bestB === undefined ||
          compareCodeUnits(ancA, bestA) < 0 ||
          (ancA === bestA && compareCodeUnits(ancB, bestB) < 0)
        ) {
          bestA = ancA;
          bestB = ancB;
        }
      }
    }

    if (bestA !== undefined && bestB !== undefined) {
      return { disjoint: true, witness: [bestA, bestB] };
    }
    return { disjoint: false };
  };

  return {
    directEdges,
    reverseEdges,
    sourcesOf,
    targetsOf,
    directFactId,
    reachableFrom,
    reachingTo,
    equivalenceClassOf,
    areDisjoint
  };
}
