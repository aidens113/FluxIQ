import type { JsonObject } from "../../../../core/index.ts";

/**
 * What says which node a target is: one text per thing that does, by its name. `exact`: another text there is another
 * node. `uncounted`: the text without its counts and prices, where it has any, since those change on one control; empty
 * where they are all it says, which tells nothing.
 */
export type AutomationStudioAttemptActNodeEvidence = Readonly<Record<string, { text: string; exact?: true; uncounted?: string }>>;

/** One call as its environment reads it: what it names, and what it sends beside that. */
export type AutomationStudioAttemptActTargetRead = {
  /** The ids it names nodes by, by parameter path. An id holds for one run. */
  ids: Readonly<Record<string, string>>;
  /** The saved nodes it holds, by parameter path. */
  nodes: Readonly<Record<string, AutomationStudioAttemptActNodeEvidence>>;
  /** Everything else it sends, by the parameters its action declares. */
  inputs: JsonObject;
  /** What its saved nodes are called. Words of the view: never kept in the clear. */
  names: readonly string[];
};
