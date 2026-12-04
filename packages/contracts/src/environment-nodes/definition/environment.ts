import type { FluxNodeActClass } from "../../fluxnode/spec/index.ts";
import type { EnvironmentNodeAttributes } from "../attributes/index.ts";
import type { EnvironmentNodeIdentity } from "../identity/index.ts";
import type { EnvironmentView } from "../view.ts";
import type { EnvironmentActionCall, EnvironmentActionReply, EnvironmentActionResult, EnvironmentActions } from "./action/index.ts";
import type { EnvironmentRecordingMapper } from "./recording/index.ts";
import type { EnvironmentScope } from "./scope.ts";
import type { EnvironmentTrace } from "./trace/index.ts";
import type { EnvironmentWords } from "./words.ts";

/** A checked, frozen environment definition with its defaults resolved. */
export type Environment<A extends EnvironmentActions = EnvironmentActions> = {
  readonly id: string;
  readonly title: string;
  readonly runtime: string;
  readonly attributes: Readonly<EnvironmentNodeAttributes>;
  readonly identity: Readonly<EnvironmentNodeIdentity>;
  readonly actions: Readonly<A>;
  readonly recording: Readonly<Record<string, EnvironmentRecordingMapper>>;
  readonly result: (reply: EnvironmentActionReply) => EnvironmentActionResult;
  readonly lastingAct?: (call: EnvironmentActionCall) => FluxNodeActClass | undefined;
  readonly check?: (call: EnvironmentActionCall, view: EnvironmentView) => true | string;
  readonly scope?: Readonly<EnvironmentScope>;
  readonly trace?: Readonly<EnvironmentTrace>;
  readonly guidance: Readonly<{ instructions: string; examples?: readonly string[] }>;
  readonly words: Readonly<EnvironmentWords>;
};
