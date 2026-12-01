import type { FluxNodeActClass } from "../../fluxnode/spec/index.ts";
import type { EnvironmentNodeAttributes } from "../attributes/index.ts";
import type { EnvironmentNodeIdentity } from "../identity/index.ts";
import type { EnvironmentActionCall, EnvironmentActionReply, EnvironmentActionResult, EnvironmentActions } from "./action/index.ts";
import type { EnvironmentRecordingMapper } from "./recording/index.ts";
import type { EnvironmentScope } from "./scope.ts";
import type { EnvironmentWords } from "./words.ts";

/** Everything Core needs to automate an environment. Shared by the host and the client. */
export type EnvironmentDefinition<A extends EnvironmentActions> = {
  /** Also the domain id, such as "ledger". Lowercase letters, digits, "_" and "-". */
  id: string;
  title: string;
  /** The FluxNode runtime id it serves, such as "ledger". One runtime per environment. */
  runtime: string;
  attributes: EnvironmentNodeAttributes;
  identity: EnvironmentNodeIdentity;
  actions: A;
  /** A person's recorded act, by event type, to an action call. */
  recording?: Record<string, EnvironmentRecordingMapper>;
  /** Default reads `payload.view` and `payload.data`. */
  result?: (reply: EnvironmentActionReply) => EnvironmentActionResult;
  /** Per call: a tap on "Send" is "send". */
  lastingAct?: (call: EnvironmentActionCall) => FluxNodeActClass | undefined;
  scope?: EnvironmentScope;
  /** The environment's own model guidance. */
  guidance: { instructions: string; examples?: readonly string[] };
  /** Default `{ view: "view", node: "item" }`. */
  words?: EnvironmentWords;
};
