import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioAttemptActNodeEvidence, AutomationStudioAttemptActTargetRead } from "./target-read.ts";

/** Two nodes an action was on, as far as the record holds them: `agree` and `differ` name the evidence both hold (the same text, another), `held` all each holds. */
type Compared = { agree: readonly string[]; differ: readonly string[]; exactDiffers: boolean; held: readonly [readonly string[], readonly string[]] };

/**
 * What an environment says of the nodes its calls act on, for the record to know an act again
 * (`./known-targets.ts`). The environment owns which node is which; the record names no attribute of one.
 */
export type AutomationStudioAttemptActTargets = {
  /** The call, read; none for one that is not the environment's. Pure: the same call reads the same wherever and whenever it is asked. */
  read(actionId: string, parameters: JsonObject): AutomationStudioAttemptActTargetRead | undefined;
  /**
   * Whether two nodes `actionId` acted on are one, as far as the environment's own weights tell. Where it cannot tell,
   * they are one.
   */
  same(actionId: string, evidence: Compared): boolean;
  /**
   * Whether the environment's matching would take one of the two for the other, as it finds a saved node again on a
   * control that reads a little otherwise by now. Looser than `same`: it may hold an act to a look, never to done.
   */
  matches(actionId: string, evidence: Compared): boolean;
  /** What says which node each node a row holds is. */
  rowNodes(row: JsonObject): readonly AutomationStudioAttemptActNodeEvidence[];
  /** A row with the nodes it holds written without where they stand. */
  row(row: JsonObject): JsonObject;
  /** What the call would lastingly do by the environment's own word, whatever it declared. */
  consequences(actionId: string, parameters: JsonObject): readonly string[];
  /** The sentence naming the item of a list the call's first target is in, in the newest view. */
  item(actionId: string, parameters: JsonObject): string | undefined;
  /** Whether an id still names a node of the newest view. */
  stands(id: string): boolean;
};
