import type { AutomationStudioFlowDocument } from "../../../flows/executable/graph/index.ts";

/** One loop of a graph: its head, and the nodes a pass of it can run. */
export type AutomationStudioGraphLoop = { headId: string; definitionId: string; members: ReadonlySet<string> };

type Graph = Pick<AutomationStudioFlowDocument, "nodes" | "edges">;

/**
 * Every loop of a graph whose head is one of `heads`. A loop's members are the
 * nodes reached from the head's `body` route that can come back to the head. An
 * outer loop's head, the one no way into the inner loop avoids, ends both walks,
 * so a loop inside another never takes the outer one's steps for its own.
 */
export function automationStudioGraphLoops(graph: Graph, heads: ReadonlySet<string>): AutomationStudioGraphLoop[] {
  const forward = new Map<string, string[]>(), backward = new Map<string, string[]>();
  const link = (links: Map<string, string[]>, from: string, to: string): void => {
    const known = links.get(from);
    if (known) known.push(to);
    else links.set(from, [to]);
  };
  for (const edge of graph.edges) {
    link(forward, edge.sourceNodeId, edge.targetNodeId);
    link(backward, edge.targetNodeId, edge.sourceNodeId);
  }
  const found = graph.nodes.filter((node) => heads.has(node.definitionId));
  const entered = graph.nodes.filter((node) => !backward.get(node.id)?.some((from) => from !== node.id)).map((node) => node.id);
  const starts = entered.length ? entered : graph.nodes.slice(0, 1).map((node) => node.id);
  /** What each head hides: the nodes no way from the start reaches but through it. */
  const reachedWithout = new Map(found.map((head) => [head.id, reach(starts, forward, new Set([head.id]))]));
  const around = (id: string): Set<string> => new Set(found.filter((head) => head.id !== id && !reachedWithout.get(head.id)!.has(id)).map((head) => head.id));
  return found.map((head) => {
    const stops = around(head.id).add(head.id);
    const body = graph.edges.filter((edge) => edge.sourceNodeId === head.id && edge.sourcePortId === "body").map((edge) => edge.targetNodeId);
    const comesBack = reach(backward.get(head.id) ?? [], backward, stops);
    return { headId: head.id, definitionId: head.definitionId, members: new Set([...reach(body, forward, stops)].filter((id) => comesBack.has(id))) };
  });
}

/** Every node reached from `from` along `links`, never entering `stops`. */
function reach(from: readonly string[], links: ReadonlyMap<string, readonly string[]>, stops: ReadonlySet<string>): Set<string> {
  const seen = new Set(from.filter((id) => !stops.has(id)));
  const queue = [...seen];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const next of links.get(id) ?? []) {
      if (stops.has(next) || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}
