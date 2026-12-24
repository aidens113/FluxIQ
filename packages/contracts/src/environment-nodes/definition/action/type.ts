import type { ZodObject, ZodRawShape } from "zod";
import type { FluxNodeActClass } from "../../../fluxnode/spec/index.ts";

/** One thing a client can do in its environment. Core registers it as the node `<environment id>.<action name>`, which the model runs through `core.run_node`. */
export type EnvironmentAction = {
  /** What the model reads. */
  description: string;
  /** Node-id parameters use `environmentNodeId()`, at the top level or below it: in an object, or in the items of a list. */
  params: ZodObject<ZodRawShape>;
  /** What comes back: the new view (default) or data. */
  returns?: "view" | "data";
  /** Set when the action itself is lasting, whatever it targets. */
  lasting?: FluxNodeActClass;
  /**
   * The environment, not the action, decides what it lastingly does (a press), so
   * a model must say with every call, an empty list for nothing, and a call that
   * does not say is refused before anyone is asked and before anything is sent.
   * `{ declaredWhen }` names a boolean parameter that makes it so when true
   * (typing that submits). Absent: a call may leave it unsaid.
   */
  consequences?: "declared" | { declaredWhen: string };
  /**
   * `"shown"`: it may be run on any node the view shows, without the node listing
   * it. Only for an action that observes: it returns data and lasts nothing.
   */
  offeredOn?: "shown";
  /**
   * Only for an action that returns data: the attributes whose values are what it
   * reads of its targets. They are the answer, so a saved step finds its target
   * again without them.
   */
  reads?: readonly string[];
  /** Explicitly allows `speculate_exec` when `lasting` is unset and no `consequences` are declared. Default false (fail-closed). */
  speculative?: boolean;
  /** Explicitly allows fail-closed symbolic knowledge-gap probing when `lasting` is unset. Default false (fail-closed). */
  explorable?: boolean;
  /** Marks an action as legitimately repeatable on the same view when repeat-policy exemptions apply. Default false. */
  repeatable?: boolean;
  /** Per-action response timeout in milliseconds (safe integer 1_000..300_000). Overrides `deadlines.actionTimeoutMs` when set. */
  timeoutMs?: number;
};
