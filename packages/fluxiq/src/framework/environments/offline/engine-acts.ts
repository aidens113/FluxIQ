import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioOfflineEngineActs } from "../../../runtime/automation-runtimes/index.ts";
import { environmentRuntimeAdapter } from "../adapter/index.ts";
import { environmentGatewayPort } from "../client/index.ts";
import type { EnvironmentDataCaptures } from "../data/index.ts";
import { createEnvironmentDispatcher } from "../dispatch/index.ts";
import { settledEnvironmentDispatch } from "../evidence/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { EnvironmentSeededViewStore } from "./seeded-view-store.ts";
import { environmentRecordingStartView } from "./start-view.ts";
import type { EnvironmentWithTrace } from "./trace-state/index.ts";
import { sayEnvironmentTargetsUnplaced } from "./unplaced.ts";

/**
 * How an environment's acts run inside one offline engine run: the same dispatch a saved Flow's
 * steps run through (`settledEnvironmentDispatch`), over the engine's own gateway, whose one session is the recording standing
 * in for the client. So a Flow's step finds its targets by identity in the views the recording
 * holds (the one the recording began in, then each the recorded answers carry), and sends the
 * client's refs for them, exactly as the live run that made the recording did. The state engine
 * answers each command from the recording; nothing reaches a live client, whose sessions are on
 * another gateway, and no model is asked.
 *
 * Rows the client streamed when the recording was made are the project's own captures, so a read is
 * read back from them, by their receipts, as the live run read it.
 *
 * The view the recording began in is read from the recording once, when the run first acts. A
 * recording with none answers a step as a client that sent no view does.
 *
 * A step whose target the recorded view does not hold, or holds more than once, is refused by the
 * dispatcher before anything is sent, as live. The state engine is told it looked
 * (`./unplaced.ts`), so a run that stops there is a gap of the recording and not a run the
 * recording was never asked about.
 */
export function environmentOfflineEngineActs(environment: EnvironmentWithTrace, rules: EnvironmentNodeRules, names: EnvironmentNames, captures?: EnvironmentDataCaptures): AutomationStudioOfflineEngineActs {
  return ({ gateway, source, projectId }) => {
    const port = environmentGatewayPort(gateway);
    let loading: Promise<EnvironmentView | undefined> | undefined;
    let start: EnvironmentView | undefined;
    const store = new EnvironmentSeededViewStore(environment, names, port, () => start);
    const stop = store.listen();
    const dispatch = settledEnvironmentDispatch({ environment, rules, names, store, dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port, captures }) });
    const adapter = environmentRuntimeAdapter(environment, names, async (request) => {
      start = await (loading ??= environmentRecordingStartView(source, environment, names));
      const outcome = await dispatch({ ...request, projectId });
      if (outcome.failure?.stage === "target_resolution" && outcome.failure.category !== "graph_validation_or_unknown_node") await sayEnvironmentTargetsUnplaced({ environment, names, store, port }, request);
      return outcome;
    });
    return { adapter, close: stop };
  };
}
