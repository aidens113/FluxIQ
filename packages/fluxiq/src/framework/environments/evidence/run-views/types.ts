import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { CoreShowMoreParams, EnvironmentViewSession } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentRunIds } from "./ids.ts";

/**
 * One run's state: its ids, what its model was shown, the view its ids were
 * last assigned to (`idMap` its ids there), the view last shown with the ids
 * it was shown with, the ranges of it shown since, in order, and the builds
 * its stored copy was written under.
 */
export type EnvironmentRunState = {
  ids: EnvironmentRunIds;
  session: EnvironmentViewSession;
  assigned?: EnvironmentView;
  idMap: ReadonlyMap<EnvironmentNode, string>;
  presented?: EnvironmentView;
  presentedIds?: ReadonlyMap<EnvironmentNode, string>;
  showings: CoreShowMoreParams[];
  builds: Set<string>;
};

/**
 * One node of a stored view: its id, and the node as the client sent it
 * (its actions, whether it is hidden, its children, and whatever else the
 * contract gives a node) but for its `ref`, which is never stored, and the
 * attributes it marks secret, whose values Core never holds. An attribute that
 * refers to other nodes holds their ids in place of their refs.
 */
export type EnvironmentStoredNode = Omit<EnvironmentNode, "ref" | "secret" | "children"> & { id: string; children?: EnvironmentStoredNode[] };

/** A stored view: the view as the client sent it, each node stored. */
export type EnvironmentStoredView = Omit<EnvironmentView, "nodes"> & { nodes: EnvironmentStoredNode[] };
