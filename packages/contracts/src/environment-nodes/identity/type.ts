/** Which attributes form an environment node's id, and where "the same node" begins. How much each attribute counts is declared with the attribute. */
export type EnvironmentNodeIdentity = {
  /** Attributes hashed into a node's id, in this order. */
  idFrom: readonly string[];
  /** Least normalized score for "the same node". */
  sameNodeAt?: number;
  /** A runner-up this close means ambiguous: refuse, never guess. */
  ambiguousWithin?: number;
};
