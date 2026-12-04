import { CORE_SHOW_MORE_TOOL_ID } from "../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, automationStudioLlmAtRunEnd, type AutomationStudioLlmEvidenceRuntimeBinding } from "../../../runtime/llm/index.ts";
import type { AutomationRuntimeClientsCarrier } from "../../automation-service/service/answer-first/client-wait/index.ts";
import { environmentClientSession, environmentViewDigest } from "../views/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";
import { environmentClients } from "./environment-clients.ts";
import { environmentModelLens, environmentModelProjection, EnvironmentSeenValues } from "./model-text/index.ts";
import { resolveEnvironmentPlanParameters } from "./plan-parameters.ts";
import { environmentRefusal } from "./refusal.ts";
import { runEnvironmentNodeCall } from "./run-node/index.ts";
import { environmentShowMoreTool, runEnvironmentShowMore } from "./show-more/index.ts";

/** The scope a call's views are kept under: one Flow of one project. */
type FlowScope = { projectId: string; flowId: string };

/**
 * The environment as Core's evidence loop sees it. Its actions are nodes of
 * the library (`runsNodes.runnable`, one `<environment>.<action>` per action),
 * which the model runs through Core's own `core.run_node`, the one path every
 * client's actions take, so drafting, written steps and replay are one path for
 * every client. Its one tool of its own is `core.show_more`, whose opening
 * answer is the view. The view is kept under `view` (each newer one replacing
 * the last), the environment's guidance is the system instructions, and node
 * ids the model wrote in a plan are made into identity records. A client's
 * `ref` is never part of an answer, and is denied as a key in case one ever were.
 *
 * With no client connected (`clients`), a run waits for the person to connect one
 * before any model is asked, and a refusal of `environment.no_client` is never put to a model.
 *
 * What a model reads of any request is projected (`projectForModel`,
 * `./model-text/`): an identity record exactly as Core writes it keeps only the
 * attributes the environment shows; any other value shaped like a record or an
 * attribute map, however wrapped or written, is withheld whole; and text that
 * repeats a value the model is not shown, of a record in the request or of a
 * view a connected client sent, is withheld whole. So a value the environment
 * never shows (declared without `showToModel`, undeclared, a ref, or secret on
 * its node) never reaches a model by any path.
 *
 * What the model was shown in a run (`views`) goes when the run ends: every
 * call that can show or resolve an id asks Core to have it released at the end
 * of the run the call belongs to (`automationStudioLlmAtRunEnd`). Two runs on
 * one Flow at once share it until the last of them ends. A call outside every
 * run keeps it for the client session it was made with, until that session
 * leaves; with no one session to keep it for, it goes as the call settles.
 */
export function environmentEvidenceRuntime(context: EnvironmentCallContext, systemInstructions: NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["systemInstructions"]>): AutomationStudioLlmEvidenceRuntimeBinding & AutomationRuntimeClientsCarrier {
  const { environment, names, store } = context;
  const lens = environmentModelLens(environment);
  const hold = viewHolds(context);
  return {
    domainId: names.domainId,
    clients: environmentClients(environment, store),
    deniedEvidenceKeys: ["ref"],
    projectForModel: environmentModelProjection(lens, new EnvironmentSeenValues(lens, store)),
    observedStateKeys: ["view"],
    systemInstructions,
    tools: [environmentShowMoreTool(environment)],
    runsNodes: { runnable: Object.keys(environment.actions).map((name) => names.action(name)) },
    async executeTool(input) {
      const settle = hold(input);
      try {
        if (input.toolId === CORE_SHOW_MORE_TOOL_ID) return runEnvironmentShowMore(context, input);
        if (input.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID) return await runEnvironmentNodeCall(context, input);
        return environmentRefusal("environment.unknown_tool", `${input.toolId} is not a tool of ${environment.id}; its actions run through ${AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID}.`);
      } finally {
        settle();
      }
    },
    async captureStateDigest() {
      const session = environmentClientSession(environment, store);
      return session.ok ? environmentViewDigest(session.view) : undefined;
    },
    resolvePlanNodeParameters: async (input) => {
      const settle = hold(input);
      try {
        return await resolveEnvironmentPlanParameters(context, input);
      } finally {
        settle();
      }
    }
  };
}

/**
 * Holds a Flow's views for as long as something may still name what they
 * showed, and lets them go after, with no clock and no count:
 *
 * - inside a run, until the last run holding them ends;
 * - outside every run, for the client session the call was made with, until
 *   that session leaves (`EnvironmentViewStore.onLeft`);
 * - outside every run with no one session to hold them for, until the call
 *   settles (the returned function, called when it does).
 *
 * Views a run holds are never let go by a session leaving or a call settling;
 * the run's end lets them go.
 */
function viewHolds(context: EnvironmentCallContext): (scope: FlowScope) => () => void {
  const { environment, store, views } = context;
  const owner = {};
  const holding = new Map<string, number>();
  const outside = new Map<string, { scope: FlowScope; sessionId?: string }>();
  const release = (key: string, scope: FlowScope): void => {
    outside.delete(key);
    views.release(scope);
  };
  store.onLeft((sessionId) => {
    for (const [key, kept] of [...outside]) {
      if (kept.sessionId === sessionId && !holding.has(key)) release(key, kept.scope);
    }
  });
  return ({ projectId, flowId }) => {
    const scope = { projectId, flowId };
    const key = JSON.stringify([projectId, flowId]);
    const held = automationStudioLlmAtRunEnd(owner, key, () => {
      const left = (holding.get(key) ?? 1) - 1;
      if (left > 0) {
        holding.set(key, left);
        return;
      }
      holding.delete(key);
      release(key, scope);
    });
    if (held === "registered") holding.set(key, (holding.get(key) ?? 0) + 1);
    if (held !== "outside") return () => {};
    const session = environmentClientSession(environment, store);
    outside.set(key, session.ok ? { scope, sessionId: session.sessionId } : { scope });
    return () => {
      const kept = outside.get(key);
      if (kept !== undefined && kept.sessionId === undefined && !holding.has(key)) release(key, scope);
    };
  };
}
