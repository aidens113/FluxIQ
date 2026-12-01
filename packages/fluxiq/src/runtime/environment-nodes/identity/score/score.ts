import type { EnvironmentNodeIdentitySource } from "../record/index.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { prepareEnvironmentNodeIdentity } from "./prepared-identity.ts";
import { scorePreparedEnvironmentNode, type EnvironmentNodeScore } from "./score-prepared.ts";

/** How well a candidate (a live node or a saved identity) matches a saved identity, weighted attribute by weighted attribute. */
export function scoreEnvironmentNode(rules: EnvironmentNodeRules, saved: EnvironmentNodeIdentitySource, candidate: EnvironmentNodeIdentitySource): EnvironmentNodeScore {
  return scorePreparedEnvironmentNode(rules, prepareEnvironmentNodeIdentity(rules, saved), prepareEnvironmentNodeIdentity(rules, candidate));
}
