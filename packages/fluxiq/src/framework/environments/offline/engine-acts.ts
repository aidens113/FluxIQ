import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioOfflineEngineActs } from "../../../runtime/automation-runtimes/index.ts";
import { environmentRuntimeAdapter } from "../adapter/index.ts";
import { environmentGatewayPort } from "../client/index.ts";
import { createEnvironmentDispatcher } from "../dispatch/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentNoStartScreenOutcome } from "./no-start-screen.ts";
import { EnvironmentSeededViewStore } from "./seeded-view-store.ts";
import { environmentRecordingStartView } from "./start-view.ts";

/**
 * How an environment's acts run inside one offline engine run: the same dispatcher a live replay
 * uses (`../dispatch/`), over the engine's own gateway, whose one session is the recording standing
 * in for the client. So a Flow's step finds its targets by identity in the views the recording
 * holds (the one the recording began in, then each the recorded answers carry), and sends the
 * client's refs for them, exactly as the live run that made the recording did. The state engine
 * answers each command from the recording; nothing reaches a live client, whose sessions are on
 * another gateway, and no model is asked.
 *
 * The view the recording began in is read from the recording once, when the run first acts.
 */
export function environmentOfflineEngineActs(environment: Environment, rules: EnvironmentNodeRules, names: EnvironmentNames): AutomationStudioOfflineEngineActs {
  return ({ gateway, source }) => {
    const port = environmentGatewayPort(gateway);
    let loading: Promise<EnvironmentView | undefined> | undefined;
    let start: EnvironmentView | undefined;
    const store = new EnvironmentSeededViewStore(environment, names, port, () => start);
    const stop = store.listen();
    const dispatch = createEnvironmentDispatcher({ environment, rules, names, store, port });
    let notCovered: string | undefined;
    const adapter = environmentRuntimeAdapter(environment, names, async (request) => {
      start = await (loading ??= environmentRecordingStartView(source, names));
      // A recording with no screen to begin in (made before the trace kept it, or by a client that never sent one) is said so, never guessed at.
      if (start === undefined && store.sessions().length === 0) {
        const outcome = await environmentNoStartScreenOutcome(request.commandContext);
        notCovered = outcome.message;
        return outcome;
      }
      return await dispatch(request);
    });
    return { adapter, close: stop, notCoveredWhy: () => notCovered };
  };
}
