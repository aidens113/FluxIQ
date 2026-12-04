import type { Environment, EnvironmentAction, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";

/** One call as its draft facts are read: the view it found and the one it left, both without what changes by itself, and the nodes it was on. */
export type EnvironmentDraftFactsCall = { environment: Environment; action: EnvironmentAction; shownParams: JsonObject; nodes: Readonly<Record<string, EnvironmentNode>>; views: { before: EnvironmentView; after: EnvironmentView }; effect: "observe" | "mutate" };
