import type { KnowledgeFact } from "../../../packages/contracts/src/connections.ts";

export type IsACycleFilterStats = {
  readonly totalIsAFacts: number;
  readonly selfLoopsRemoved: number;
  readonly cycleEdgesRemoved: number;
  readonly sccCountBefore: number;
  readonly largestSccBefore: number;
  readonly remainingCycles: number;
};

export type IsACycleFilterResult = {
  readonly keptFacts: readonly KnowledgeFact[];
  readonly quarantinedFacts: readonly KnowledgeFact[];
  readonly stats: IsACycleFilterStats;
};

type IsAEdge = {
  readonly edgeIndex: number;
  readonly factIndex: number;
  readonly fact: KnowledgeFact;
  readonly from: number;
  readonly to: number;
  readonly child: string;
  readonly parent: string;
  readonly sourceRank: number;
};

function extractBinaryIsA(fact: KnowledgeFact): readonly [child: string, parent: string] | undefined {
  if (fact.predicate !== "is_a" || fact.args.length !== 2) {
    return undefined;
  }
  const childArg = fact.args[0];
  const parentArg = fact.args[1];
  if (
    childArg?.kind !== "literal" ||
    typeof childArg.value !== "string" ||
    parentArg?.kind !== "literal" ||
    typeof parentArg.value !== "string"
  ) {
    return undefined;
  }
  return [childArg.value, parentArg.value];
}

/** Lower numeric rank means higher trust (kept longer); higher rank means noisier (quarantined first). */
function singleSourceRank(rawSource: string): number {
  const normalized = rawSource.trim().toLowerCase();
  if (
    normalized.startsWith("fluxiq") ||
    normalized.startsWith("curated") ||
    normalized.startsWith("core")
  ) {
    return 10;
  }
  if (normalized.startsWith("iso-4217") || normalized.startsWith("iso_4217")) {
    return 20;
  }
  if (normalized.startsWith("schema.org") || normalized.startsWith("schema-org")) {
    return 30;
  }
  if (normalized.startsWith("oewn") || normalized.startsWith("wordnet")) {
    return 40;
  }
  if (normalized.startsWith("verbnet")) {
    return 50;
  }
  if (normalized.startsWith("wikidata")) {
    return 60;
  }
  if (normalized.startsWith("conceptnet")) {
    return 90;
  }
  return 70;
}

function resolveSourceRank(source: string | undefined): number {
  if (source === undefined || source.trim().length === 0) {
    return 80;
  }
  const parts = source
    .split(" | ")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return 80;
  }
  let bestRank = Number.POSITIVE_INFINITY;
  for (const part of parts) {
    const rank = singleSourceRank(part);
    if (rank < bestRank) {
      bestRank = rank;
    }
  }
  return bestRank;
}

/**
 * Sorts candidate intra-SCC edges so the first element is removed first:
 * noisier source rank first, then lexicographically later source string, then
 * lexicographically later fact.id, then child/parent/index for total determinism.
 */
function compareEdgeRemovalPriority(left: IsAEdge, right: IsAEdge): number {
  if (left.sourceRank !== right.sourceRank) {
    return right.sourceRank - left.sourceRank;
  }
  const leftSource = left.fact.source ?? "";
  const rightSource = right.fact.source ?? "";
  if (leftSource !== rightSource) {
    return leftSource > rightSource ? -1 : 1;
  }
  if (left.fact.id !== right.fact.id) {
    return left.fact.id > right.fact.id ? -1 : 1;
  }
  if (left.child !== right.child) {
    return left.child > right.child ? -1 : 1;
  }
  if (left.parent !== right.parent) {
    return left.parent > right.parent ? -1 : 1;
  }
  return right.factIndex - left.factIndex;
}

/**
 * Iterative (non-recursive) Tarjan SCC algorithm safe on 100k+ node chains.
 * Returns only non-trivial strongly connected components (size > 1).
 */
function findNonTrivialSccsDense(
  nodeCount: number,
  adjEdge: readonly (readonly number[])[],
  adjTo: readonly (readonly number[])[],
  edgeActive: Uint8Array
): number[][] {
  const indices = new Int32Array(nodeCount);
  indices.fill(-1);
  const lowlink = new Int32Array(nodeCount);
  const onStack = new Uint8Array(nodeCount);
  const tarjanStack: number[] = [];
  const callNode: number[] = [];
  const callEdgePos: number[] = [];
  const nonTrivialSccs: number[][] = [];
  let nextIndex = 0;

  for (let start = 0; start < nodeCount; start += 1) {
    if (indices[start] !== -1) {
      continue;
    }

    indices[start] = nextIndex;
    lowlink[start] = nextIndex;
    nextIndex += 1;
    tarjanStack.push(start);
    onStack[start] = 1;
    callNode.push(start);
    callEdgePos.push(0);

    while (callNode.length > 0) {
      const top = callNode.length - 1;
      const v = callNode[top]!;
      const edges = adjEdge[v]!;
      const targets = adjTo[v]!;
      let pos = callEdgePos[top]!;

      let descended = false;
      while (pos < edges.length) {
        const edgeIndex = edges[pos]!;
        const w = targets[pos]!;
        pos += 1;
        if (edgeActive[edgeIndex] === 0) {
          continue;
        }
        if (indices[w] === -1) {
          callEdgePos[top] = pos;
          indices[w] = nextIndex;
          lowlink[w] = nextIndex;
          nextIndex += 1;
          tarjanStack.push(w);
          onStack[w] = 1;
          callNode.push(w);
          callEdgePos.push(0);
          descended = true;
          break;
        }
        if (onStack[w] === 1) {
          const wIndex = indices[w]!;
          if (wIndex < lowlink[v]!) {
            lowlink[v] = wIndex;
          }
        }
      }

      if (descended) {
        continue;
      }

      if (lowlink[v] === indices[v]) {
        const component: number[] = [];
        while (tarjanStack.length > 0) {
          const member = tarjanStack.pop()!;
          onStack[member] = 0;
          component.push(member);
          if (member === v) {
            break;
          }
        }
        if (component.length > 1) {
          nonTrivialSccs.push(component);
        }
      }

      callNode.pop();
      callEdgePos.pop();
      if (callNode.length > 0) {
        const parent = callNode[callNode.length - 1]!;
        const childLow = lowlink[v]!;
        if (childLow < lowlink[parent]!) {
          lowlink[parent] = childLow;
        }
      }
    }
  }

  return nonTrivialSccs;
}

function canReachDense(
  start: number,
  target: number,
  adjEdge: readonly (readonly number[])[],
  adjTo: readonly (readonly number[])[],
  edgeActive: Uint8Array,
  visited: Int32Array,
  visitToken: number
): boolean {
  const queue: number[] = [start];
  visited[start] = visitToken;
  let head = 0;

  while (head < queue.length) {
    const current = queue[head]!;
    head += 1;
    const edges = adjEdge[current]!;
    const targets = adjTo[current]!;
    for (let i = 0; i < edges.length; i += 1) {
      if (edgeActive[edges[i]!] === 0) {
        continue;
      }
      const next = targets[i]!;
      if (next === target) {
        return true;
      }
      if (visited[next] !== visitToken) {
        visited[next] = visitToken;
        queue.push(next);
      }
    }
  }

  return false;
}

/**
 * Quarantines self-loops and deterministically breaks every strongly connected cycle in binary
 * literal-string `is_a(child, parent)` facts using an iterative Tarjan SCC decomposition so the
 * resulting `is_a` graph is guaranteed to be a strict DAG with zero remaining cycles.
 */
export function filterCyclicIsAFacts(facts: readonly KnowledgeFact[]): IsACycleFilterResult {
  const quarantined = new Uint8Array(facts.length);
  const nodeIdByName = new Map<string, number>();
  const globalAdjEdge: number[][] = [];
  const globalAdjTo: number[][] = [];
  const edges: IsAEdge[] = [];

  let totalIsAFacts = 0;
  let selfLoopsRemoved = 0;

  const internNode = (name: string): number => {
    const existing = nodeIdByName.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const assigned = nodeIdByName.size;
    nodeIdByName.set(name, assigned);
    globalAdjEdge.push([]);
    globalAdjTo.push([]);
    return assigned;
  };

  for (let factIndex = 0; factIndex < facts.length; factIndex += 1) {
    const fact = facts[factIndex]!;
    const pair = extractBinaryIsA(fact);
    if (pair === undefined) {
      continue;
    }
    totalIsAFacts += 1;
    const [child, parent] = pair;
    if (child === parent) {
      quarantined[factIndex] = 1;
      selfLoopsRemoved += 1;
      continue;
    }
    const from = internNode(child);
    const to = internNode(parent);
    const edgeIndex = edges.length;
    edges.push({
      edgeIndex,
      factIndex,
      fact,
      from,
      to,
      child,
      parent,
      sourceRank: resolveSourceRank(fact.source)
    });
    globalAdjEdge[from]!.push(edgeIndex);
    globalAdjTo[from]!.push(to);
  }

  const nodeCount = nodeIdByName.size;
  const edgeActive = new Uint8Array(edges.length);
  edgeActive.fill(1);

  const initialSccs = findNonTrivialSccsDense(nodeCount, globalAdjEdge, globalAdjTo, edgeActive);
  const sccCountBefore = initialSccs.length;
  let largestSccBefore = 0;
  for (const component of initialSccs) {
    if (component.length > largestSccBefore) {
      largestSccBefore = component.length;
    }
  }

  const localIdByGlobal = new Int32Array(nodeCount);
  const membershipStamp = new Int32Array(nodeCount);
  let currentStamp = 0;
  const workQueue: number[][] = [...initialSccs];
  let cycleEdgesRemoved = 0;

  while (workQueue.length > 0) {
    const component = workQueue.pop()!;
    const size = component.length;
    if (size <= 1) {
      continue;
    }

    currentStamp += 1;
    for (let localId = 0; localId < size; localId += 1) {
      const globalId = component[localId]!;
      membershipStamp[globalId] = currentStamp;
      localIdByGlobal[globalId] = localId;
    }

    const localAdjEdge: number[][] = Array.from({ length: size }, () => []);
    const localAdjTo: number[][] = Array.from({ length: size }, () => []);
    const intraEdges: IsAEdge[] = [];

    for (let localFrom = 0; localFrom < size; localFrom += 1) {
      const globalFrom = component[localFrom]!;
      const outEdges = globalAdjEdge[globalFrom]!;
      const outTargets = globalAdjTo[globalFrom]!;
      for (let i = 0; i < outEdges.length; i += 1) {
        const edgeIndex = outEdges[i]!;
        if (edgeActive[edgeIndex] === 0) {
          continue;
        }
        const globalTo = outTargets[i]!;
        if (membershipStamp[globalTo] !== currentStamp) {
          continue;
        }
        const localTo = localIdByGlobal[globalTo]!;
        localAdjEdge[localFrom]!.push(edgeIndex);
        localAdjTo[localFrom]!.push(localTo);
        intraEdges.push(edges[edgeIndex]!);
      }
    }

    intraEdges.sort(compareEdgeRemovalPriority);

    const visited = new Int32Array(size);
    let visitToken = 0;

    for (const candidate of intraEdges) {
      if (edgeActive[candidate.edgeIndex] === 0) {
        continue;
      }
      edgeActive[candidate.edgeIndex] = 0;
      quarantined[candidate.factIndex] = 1;
      cycleEdgesRemoved += 1;

      const localFrom = localIdByGlobal[candidate.from]!;
      const localTo = localIdByGlobal[candidate.to]!;
      visitToken += 1;
      if (!canReachDense(localFrom, localTo, localAdjEdge, localAdjTo, edgeActive, visited, visitToken)) {
        const subSccs = findNonTrivialSccsDense(size, localAdjEdge, localAdjTo, edgeActive);
        for (const subComponent of subSccs) {
          workQueue.push(subComponent.map((localNode) => component[localNode]!));
        }
        break;
      }
    }
  }

  const remainingSccs = findNonTrivialSccsDense(nodeCount, globalAdjEdge, globalAdjTo, edgeActive);
  let remainingSelfLoops = 0;
  for (let i = 0; i < edges.length; i += 1) {
    if (edgeActive[i] === 1 && edges[i]!.from === edges[i]!.to) {
      remainingSelfLoops += 1;
    }
  }
  const remainingCycles = remainingSccs.length + remainingSelfLoops;
  if (remainingCycles !== 0) {
    throw new Error(`is_a_cycle_filter.remaining_cycles_nonzero:${String(remainingCycles)}`);
  }

  const keptFacts: KnowledgeFact[] = [];
  const quarantinedFacts: KnowledgeFact[] = [];
  for (let i = 0; i < facts.length; i += 1) {
    const fact = facts[i]!;
    if (quarantined[i] === 1) {
      quarantinedFacts.push(fact);
    } else {
      keptFacts.push(fact);
    }
  }

  return {
    keptFacts,
    quarantinedFacts,
    stats: {
      totalIsAFacts,
      selfLoopsRemoved,
      cycleEdgesRemoved,
      sccCountBefore,
      largestSccBefore,
      remainingCycles
    }
  };
}
