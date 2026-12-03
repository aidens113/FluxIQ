import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { EnvironmentClientPort } from "../client/index.ts";
import type { EnvironmentDispatch } from "../dispatch/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import type { EnvironmentViewStore } from "../views/index.ts";
import type { EnvironmentDataCaptures } from "./data-captures.ts";
import type { EnvironmentRunViews } from "./run-views.ts";

/** Everything a model call on the environment reads: its definition, the client, the views it reported, what each build was shown, and the no-model dispatch a replayed step runs through. */
export type EnvironmentCallContext = {
  environment: Environment;
  rules: EnvironmentNodeRules;
  names: EnvironmentNames;
  store: EnvironmentViewStore;
  port: EnvironmentClientPort;
  dispatch: EnvironmentDispatch;
  views: EnvironmentRunViews;
  /** Where the rows its reads come back with are captured; without one, a read's rows stay in the run. */
  captures?: EnvironmentDataCaptures;
};
