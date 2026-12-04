import type { EnvironmentNodeAttributeMap } from "./attribute-map.ts";

/** Anything in an environment the model can see, act on or read. */
export type EnvironmentNode = {
  /** The client's own pointer; never shown, never part of identity. */
  ref: string;
  /** All node data; the environment definition says what each attribute is for. */
  attributes: EnvironmentNodeAttributeMap;
  /** Attribute names that are secret on this node. Their values never leave the client: a node names them here without a value, and Core drops any value it receives, so one is never shown, hashed or stored. */
  secret?: readonly string[];
  /** Which declared actions apply to this node; always shown. */
  actions?: readonly string[];
  /**
   * The client's report that this node, with everything beneath it, is not in
   * front of a person now (a closed menu, a collapsed section). Core still gives
   * it an id and keeps it, but leaves it out of the view the model reads, until a
   * view of the client no longer marks it.
   */
  hidden?: true;
  children?: EnvironmentNode[];
};
