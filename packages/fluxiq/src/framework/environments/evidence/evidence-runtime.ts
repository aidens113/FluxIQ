import { createHash } from "node:crypto";
import { environmentActionInputSchema, environmentActionNodeParams, type Environment, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../core/index.ts";
import { CORE_SHOW_MORE_TOOL_ID, environmentNodeKeyParts, type EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { PredictionSnapshotNode, PredictionStateSnapshot } from "../../../runtime/next-action-prediction/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, automationStudioLlmAtRunEnd, type AutomationStudioLlmEvidenceRuntimeBinding, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../runtime/llm/index.ts";
import type { AutomationRuntimeClientsCarrier } from "../../automation-service/service/answer-first/client-wait/index.ts";
import { environmentClientSession } from "../views/index.ts";
import { environmentActTargets } from "./act-targets/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";
import { describeEnvironmentCall, environmentCoreLook, environmentJudgeEvidence, validateEnvironmentContinuation } from "./hooks/index.ts";
import { environmentClients } from "./environment-clients.ts";
import { environmentModelLens, environmentModelProjection } from "./model-text/index.ts";
import { resolveEnvironmentPlanParameters } from "./plan-parameters.ts";
import { environmentRefusal } from "./refusal.ts";
import { runEnvironmentNodeCall } from "./run-node/index.ts";
import { environmentShowMoreTool, runEnvironmentShowMore } from "./show-more/index.ts";
import { environmentUnsavedDiagnostic } from "./unsaved-diagnostic.ts";

/** The scope a call's views are kept under: one Flow of one project. */
type FlowScope = { projectId: string; flowId: string };

/**
 * The environment as Core's evidence loop sees it. Its actions are nodes of
 * the library (`runsNodes.runnable`, one `<environment>.<action>` per action),
 * which the model runs through Core's own `core.run_node`, the one path every
 * client's actions take, so drafting, written steps and replay are one path for
 * every client. Its one tool of its own is `core.show_more`, whose opening
 * answer is the view. The view is kept under `view` (each newer one replacing
 * the last, whole), and a node the client marks hidden is never in one. The
 * environment's guidance is the system instructions, and node
 * ids the model wrote in a plan are made into identity records. A client's
 * `ref` is never part of an answer, and is denied as a key in case one ever were.
 *
 * With no client connected (`clients`), a run waits for the person to connect one
 * before any model is asked, and a refusal of `environment.no_client` is never put to a model.
 *
 * The rest of what Core asks is answered from the same views (`./hooks/`): the
 * look Core takes itself, for the before and after a judge is shown, which moves
 * nothing the model may name; the words a call names; what a judge is shown of an
 * answer; and whether the next call of a batch still stands. Which node an act was
 * on, so a lasting one is known again when its node moved, is `actTargets`; a call
 * of one of its actions asks Core to admit its act at the point it sends it
 * (`admitsActsAtSend`), where its targets are found and it is permitted.
 *
 * A value the environment never shows (declared with `showToModel: false`,
 * undeclared, a ref, or secret on its node) is in nothing written for a model:
 * the view, an answer and a preview are made from shown attributes, a call is
 * told by the words of those. A client's own words are its to choose, screened
 * for secrets alone (`../client-text/`). What a step keeps of its target is an
 * identity record, which holds more than that, so every request is projected
 * (`projectForModel`, `./model-text/`): a record Core wrote keeps only the
 * attributes the environment shows. Nothing else in a request is read, searched
 * or changed.
 *
 * What the model was shown in a run (`views`) goes when the run ends: every
 * call that can show or resolve an id asks Core to have it released at the end
 * of the run the call belongs to (`automationStudioLlmAtRunEnd`). Two runs on
 * one Flow at once share it until the last of them ends. A call outside every
 * run keeps it for the client session it was made with, until that session
 * leaves; with no one session to keep it for, it goes as the call settles.
 *
 * A call first reads back what a host that restarted left of its run
 * (`EnvironmentRunViews.restore`), and answers once what it showed is kept; a
 * copy that could not be kept is said on the answer's diagnostic, for whoever
 * reads the run, never to the model. What is held for a build goes when Core
 * ends it (`buildEnded`).
 */
export function environmentEvidenceRuntime(context: EnvironmentCallContext, systemInstructions: NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["systemInstructions"]>): AutomationStudioLlmEvidenceRuntimeBinding & AutomationRuntimeClientsCarrier {
  const { environment, names, store, views } = context;
  /** The Flows whose views a call has read back, until they are let go. */
  const readBack = new Set<string>();
  /** The words each of their ids had when a call named it, so a control a call took away is still said. */
  const named = new Map<string, Map<string, string>>();
  const hold = viewHolds(context, (key) => {
    readBack.delete(key);
    named.delete(key);
  });
  /** One call on a Flow's views: they are read back first when a restart left them, and held for as long as they may be named. */
  const onViews = async <Answer>({ projectId, flowId }: FlowScope, call: () => Answer | Promise<Answer>): Promise<Answer> => {
    const scope = { projectId, flowId };
    const settle = hold(scope);
    try {
      await views.restore(scope);
      readBack.add(flowKey(scope));
      return await call();
    } finally {
      settle();
    }
  };
  /**
   * One question on a Flow's views that Core asks without waiting, so nothing can be read back for it: `shown` says
   * whether a call already did. Before one has, no id may be looked up, since that would start the run anew over what a
   * restarted host left of it.
   */
  const askedOnViews = <Answer>({ projectId, flowId }: FlowScope, ask: (shown: boolean) => Answer): Answer => {
    const scope = { projectId, flowId };
    if (!readBack.has(flowKey(scope))) return ask(false);
    const settle = hold(scope);
    try {
      return ask(true);
    } finally {
      settle();
    }
  };
  const arrival = environmentArrivalNode(environment, names);
  return {
    domainId: names.domainId,
    clients: environmentClients(environment, store),
    deniedEvidenceKeys: ["ref"],
    projectForModel: environmentModelProjection(environmentModelLens(environment)),
    observedStateKeys: ["view"],
    systemInstructions,
    projectJudgeEvidence: environmentJudgeEvidence(environment, names),
    judgeEvidenceVersion: 1,
    describeCall: (input) => askedOnViews(input, (shown) => {
      const key = flowKey(input);
      const words = named.get(key) ?? new Map<string, string>();
      if (shown) named.set(key, words);
      return describeEnvironmentCall(context, input, { shown, named: words });
    }),
    validateActionContinuation: (input) => askedOnViews(input, (shown) => validateEnvironmentContinuation(context, input, shown)),
    tools: [environmentShowMoreTool(environment)],
    runsNodes: {
      runnable: Object.keys(environment.actions).map((name) => names.action(name)),
      ...(arrival === undefined ? {} : { arrival })
    },
    executeTool: (input) => onViews(input, async () => {
      const answer = await run(input);
      return environmentUnsavedDiagnostic(answer, await views.unsaved({ projectId: input.projectId, flowId: input.flowId }));
    }),
    admitsActsAtSend: ({ toolId, value }) => toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID && typeof value.node === "string" && names.actionOf(value.node) !== undefined,
    isRepeatableAction: ({ toolId, value }) => {
      if (toolId !== AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID || typeof value.node !== "string") return false;
      const actionName = names.actionOf(value.node);
      return actionName !== undefined && environment.actions[actionName]?.repeatable === true;
    },
    actTargets: (scope) => environmentActTargets(context, (ask) => askedOnViews(scope, (shown) => (shown ? ask() : undefined)), scope),
    resolvePlanNodeParameters: (input) => onViews(input, () => resolveEnvironmentPlanParameters(context, input)),
    preparePrediction: (hint) => {
      if (!context.port.sendPrepareHint) return;
      try {
        const session = environmentClientSession(environment, store);
        if (!session.ok) return;
        context.port.sendPrepareHint(session.sessionId, hint);
      } catch {
        /* best-effort: advisory prepare hint must never throw into the step loop */
      }
    },
    predictionActionSafety: (nodeId) => {
      const actionName = names.actionOf(nodeId);
      if (actionName === undefined) return undefined;
      const action = environment.actions[actionName];
      if (!action) return undefined;
      return {
        action: {
          ...(action.lasting !== undefined ? { lasting: action.lasting } : {}),
          ...(action.consequences !== undefined ? { consequences: action.consequences } : {}),
          ...(action.returns !== undefined ? { returns: action.returns } : {}),
          ...(action.speculative !== undefined ? { speculative: action.speculative } : {})
        },
        ...(action.returns === "data" && action.lasting === undefined && action.consequences === undefined ? { mutates: false } : {})
      };
    },
    predictionStateSnapshot: () => {
      const session = environmentClientSession(environment, store);
      if (!session.ok) return undefined;
      return environmentViewToPredictionSnapshot(context.rules, session.view);
    },
    buildEnded: (build) => views.buildEnded(build)
  };

  function run(input: Parameters<AutomationStudioLlmEvidenceRuntimeBinding["executeTool"]>[0]): AutomationStudioLlmEvidenceToolExecutionResult | Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
    const looked = environmentCoreLook(context, input);
    if (looked !== undefined) return looked;
    if (input.toolId === CORE_SHOW_MORE_TOOL_ID) return runEnvironmentShowMore(context, input);
    if (input.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID) return runEnvironmentNodeCall(context, input);
    return environmentRefusal("environment.unknown_tool", `${input.toolId} is not a tool of ${environment.id}; its actions run through ${AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID}.`);
  }
}

/**
 * Holds a Flow's views for as long as something may still name what they
 * showed, and lets them go after, with no clock and no count:
 *
 * - inside a run, until the last run holding them ends;
 * - outside every run, for the client session the call was made with, until
 *   that session leaves (`EnvironmentViewStore.onLeft`);
 * - outside every run with no one session to hold them for, until the call
 *   settles (the returned function, called when it does);
 * - for a call still running when its run ended or its session left, until it
 *   settles: what it shows after that is nobody's to name.
 *
 * Views a run holds are never let go by a session leaving or a call settling;
 * the run's end lets them go.
 */
function viewHolds(context: EnvironmentCallContext, letGo: (key: string) => void): (scope: FlowScope) => () => void {
  const { environment, store, views } = context;
  const owner = {};
  const holding = new Map<string, number>();
  const outside = new Map<string, { scope: FlowScope; sessionId?: string }>();
  const release = (key: string, scope: FlowScope): void => {
    outside.delete(key);
    letGo(key);
    views.release(scope);
  };
  store.onLeft((sessionId) => {
    for (const [key, kept] of [...outside]) {
      if (kept.sessionId === sessionId && !holding.has(key)) release(key, kept.scope);
    }
  });
  return ({ projectId, flowId }) => {
    const scope = { projectId, flowId };
    const key = flowKey(scope);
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
    if (held === "outside") {
      const session = environmentClientSession(environment, store);
      outside.set(key, session.ok ? { scope, sessionId: session.sessionId } : { scope });
    }
    return () => {
      const kept = outside.get(key);
      if (holding.has(key) || kept?.sessionId !== undefined) return;
      release(key, scope);
    };
  };
}

function flowKey({ projectId, flowId }: FlowScope): string {
  return JSON.stringify([projectId, flowId]);
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function environmentViewToPredictionSnapshot(
  rules: EnvironmentNodeRules,
  view: EnvironmentView
): PredictionStateSnapshot {
  const nodes: PredictionSnapshotNode[] = [];
  const actions = new Set<string>();
  const visit = (list: readonly EnvironmentNode[]): void => {
    for (const node of list) {
      if (node.hidden) continue;
      const secretNames = new Set(node.secret ?? []);
      const nodeActions = [...(node.actions ?? [])].sort();
      for (const actionName of nodeActions) actions.add(actionName);
      const attrs: Record<string, JsonValue> = {};
      for (const [key, val] of Object.entries(node.attributes)) {
        if (!secretNames.has(key) && val !== undefined) attrs[key] = val as JsonValue;
      }
      nodes.push({
        identityDigest: sha256Hex(JSON.stringify(environmentNodeKeyParts(rules, node))),
        actions: nodeActions,
        ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
        ...(secretNames.size > 0 ? { secretAttrNames: [...secretNames] } : {})
      });
      if (node.children?.length) visit(node.children);
    }
  };
  visit(view.nodes);
  const routeDigest = view.context ? sha256Hex(JSON.stringify(Object.entries(view.context).sort(([a], [b]) => a.localeCompare(b)))) : undefined;
  return {
    ...(routeDigest !== undefined ? { routeDigest } : {}),
    availableActions: [...actions].sort(),
    nodes,
    incomplete: !view.settled
  };
}

/** The single non-lasting, node-free absolute move that reaches a start location, when the environment declares `scope.atStart` and `trace.viewMove`. */
function environmentArrivalNode(environment: Environment, names: EnvironmentCallContext["names"]): { node: string; parameter: string } | undefined {
  if (environment.scope?.atStart === undefined || environment.trace?.viewMove === undefined) return undefined;
  const matches: Array<{ node: string; parameter: string }> = [];
  for (const [name, action] of Object.entries(environment.actions)) {
    if (action.returns === "data" || action.lasting !== undefined || action.consequences !== undefined) continue;
    if (environmentActionNodeParams(action).length > 0) continue;
    const schema = environmentActionInputSchema(action);
    const required = Array.isArray(schema.required) ? schema.required.filter((entry): entry is string => typeof entry === "string") : [];
    if (required.length !== 1) continue;
    const parameter = required[0]!;
    const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties) ? schema.properties as Record<string, unknown> : undefined;
    const field = properties?.[parameter];
    if (!field || typeof field !== "object" || Array.isArray(field)) continue;
    const prop = field as { type?: unknown; enum?: unknown; const?: unknown };
    if (prop.type !== "string" || prop.enum !== undefined || prop.const !== undefined) continue;
    if (environment.trace.viewMove({ action: name, params: { [parameter]: "" }, nodes: {} }) !== "absolute") continue;
    matches.push({ node: names.action(name), parameter });
  }
  return matches.length === 1 ? matches[0] : undefined;
}
