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
  children?: EnvironmentNode[];
};
