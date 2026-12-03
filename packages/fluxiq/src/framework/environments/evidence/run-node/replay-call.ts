import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { isAutomationStudioActionConsequence, type AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { AUTOMATION_STUDIO_NODE_REPLAY_KEY, AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentParametersWithoutRecordOutput } from "../../data/index.ts";
import type { EnvironmentDispatchOutcome } from "../../dispatch/index.ts";
import { environmentRouteState } from "../../host-runtime/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, environmentCallRefusal, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { resolveEnvironmentSavedTargets } from "../../targets/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentCallRows } from "./data-evidence.ts";
import { environmentActChangedNothing, environmentActLanded, EnvironmentSelfChanges, environmentStateDigest, environmentViewsUnchanged, type EnvironmentMadeAct } from "./effect/index.ts";
import { environmentNeedsPerson, environmentPersonCall } from "./person/index.ts";
import { environmentLostAnswerFailure, environmentNotReadyFailure, environmentUncertainFailure, runEnvironmentCallWithRetries, type EnvironmentCallAttempt } from "./retries/index.ts";

const CODES = AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES;

/** A step that was not sent, with its answer. */
type Refused = { kind: "refused"; answer: AutomationStudioLlmEvidenceToolExecutionResult };
/** A step that was sent: the act, and what the dispatch answered. `code` and `message` are Core's own, where the answer's are not what it came to. */
type Sent = { kind: "sent"; act: EnvironmentMadeAct; outcome: EnvironmentDispatchOutcome; code?: string; message?: string };
type Came = Refused | Sent;

/**
 * A step of the draft run again by Core's test (`runtime/llm/node-tools/replay/`),
 * through the same `core.run_node` it was taken by. The step carries what the
 * Flow keeps (`ranWith`): each target as its identity record, so it is found
 * in the newest view by identity and run through the environment's no-model
 * dispatch, exactly as the saved Flow runs it.
 *
 * - `step` runs it. Declared consequences Core cannot read, an act class it
 *   does not know, or the environment's own check refuse it (`failed`), as they
 *   do a live call. A lasting step asks the permission gate first, once, as a
 *   live call does, and the dispatch then acts only on the targets approved (the
 *   same client, each target the same identity) and only if they need no
 *   permission beyond what was asked. It answers `replayed` when it was done,
 *   and `failed` otherwise.
 * - `verify` runs nothing: `verified` when every target is found, unambiguous
 *   and offering the action; `failed` with the reason otherwise.
 * - `reset` is refused as `reset_failed`: an environment declares no way to put
 *   its client back, and the environment never states a `from` to reset to.
 *
 * Both run under Core's one retry rule (`./retries/`), and what came of a step
 * is judged as a live call's is (`./effect/`, `./person/`): waited out on what
 * the client reports, a lost answer settled by looking, a lasting act never made
 * again on a guess, an act that changed nothing failed.
 *
 * Every answer uses Core's closed replay codes only; why, in the environment's
 * own words, is in the evidence beside it, and what the client said is
 * screened against every view the step saw, as on the live path.
 */
export async function runEnvironmentReplayCall(context: EnvironmentCallContext, input: EnvironmentNodeCallScope & { signal?: AbortSignal }): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, names, store, views, dispatch } = context;
  const kind = input.value[AUTOMATION_STUDIO_NODE_REPLAY_KEY];
  if (kind === "reset") return answer(CODES.resetFailed, { ok: false, code: "environment.reset_unavailable", message: `${environment.title} declares no way to put its client back.` });
  if (kind !== "step" && kind !== "verify") return answer(CODES.failed, { ok: false, code: "environment.replay_unknown", message: "A replay is a reset, a step or a verify." });
  const node = typeof input.value.node === "string" ? input.value.node : "";
  const actionName = names.actionOf(node);
  const action = actionName === undefined ? undefined : environment.actions[actionName];
  if (actionName === undefined || action === undefined) return answer(CODES.failed, { ok: false, code: "environment.node_not_runnable", message: `${node || "That node"} is not a node of ${environment.id}.` });
  const given = input.value.consequences;
  if (kind === "step" && given !== undefined && given !== null && (!Array.isArray(given) || !given.every(isAutomationStudioActionConsequence))) {
    return answer(CODES.failed, { ok: false, code: "environment.consequences_unreadable", message: `The consequences of ${node} must be a list of Core's consequence classes.` });
  }
  const declared: AutomationStudioActionConsequence[] = Array.isArray(given) ? given.filter(isAutomationStudioActionConsequence) : [];
  const parameters = environmentParametersWithoutRecordOutput(action, record(input.value.parameters) ?? {});
  const changes = EnvironmentSelfChanges.of(store, rules);
  const seen: unknown[] = [];
  const acting = new Map<string, (left: EnvironmentView | undefined) => void>();
  let origin: { sessionId: string; view: EnvironmentView } | undefined;
  let consequences: AutomationStudioActionConsequence[] = [];
  let approved: { sessionId: string; targets: Record<string, EnvironmentNodeAttributeMap> } | undefined;
  let idle: Sent | undefined;

  try {
    const ran = await runEnvironmentCallWithRetries<Came>({
      store,
      node,
      observes: action.returns === "data" || kind === "verify",
      consequences: () => consequences,
      attempt: () => attempt(actionName),
      settle: async ({ came }) => (came.kind === "sent" ? await environmentActLanded(context, came.act, input.signal) : "unknown"),
      signal: input.signal
    });
    const { came, failure } = ran.last;
    if (came.kind === "refused") return failure === undefined || ran.last.ok ? came.answer : { ...came.answer, failure };
    return await answerOf(came, ran.last.ok || ran.lastingAct === "landed", ran.lastingAct, failure);
  } finally {
    for (const [sessionId, over] of acting) over(store.latest(sessionId));
  }

  async function attempt(name: string): Promise<EnvironmentCallAttempt<Came>> {
    const session = environmentClientSession(environment, store);
    if (!session.ok) return refused(session.code, session.message, {}, () => environmentClientSession(environment, store).ok);
    const { sessionId, view } = session;
    seen.push(view);
    origin ??= { sessionId, view };
    if (idle !== undefined && changedSince(idle, sessionId, view)) return { came: idle, ok: true };
    if (!view.settled) return refused("environment.view_not_settled", `The ${environment.words.view} has not settled yet.`, {}, () => store.latest(sessionId)?.settled === true);
    const resolved = resolveEnvironmentSavedTargets(rules, name, action!, view, parameters);
    if (!resolved.ok) return refused(resolved.code, resolved.message, { parameter: resolved.parameter }, () => {
      const now = store.latest(sessionId);
      return now !== undefined && now !== view && now.settled && resolveEnvironmentSavedTargets(rules, name, action!, now, parameters).ok;
    });
    if (kind === "verify") return { came: { kind: "refused", answer: answer(CODES.verified, { ok: true, node, status: "verified" }) }, ok: true };
    const call = { action: name, params: parameters, nodes: resolved.nodes };
    const refusal = environmentCallRefusal(context, call, view);
    if (refusal) return refused(refusal.code, refusal.message);
    if (approved === undefined) {
      let needed: AutomationStudioActionConsequence[];
      try {
        needed = environmentCallConsequences(environment, call, declared);
      } catch (error) {
        if (error instanceof EnvironmentInvalidLastingActError) return refused(error.code, error.message);
        throw error;
      }
      if (needed.length > 0) {
        const verdict = await input.permission(environmentActionDeclaration(environment, call, needed));
        if (!verdict.permitted) return refused("permission_required", `${node} needs permission to ${needed.join(", ")}.`, { missing: [...verdict.missing] });
      }
      consequences = needed;
      // The dispatch finds the targets again in the newest view: it acts only on the ones approved here, and only within what was asked.
      approved = { sessionId, targets: resolved.nodes };
    }
    if (!acting.has(sessionId)) acting.set(sessionId, changes.acting(sessionId));
    const outcome = await dispatch({ outputId: node, parameters, consequences, approved, ...(input.signal === undefined ? {} : { signal: input.signal }) });
    seen.push(store.latest(sessionId));
    return await answered({ kind: "sent", act: { sessionId, before: view, targets: resolved.nodes, lasting: consequences.length > 0 }, outcome });
  }

  /** What the dispatch answered of the step. A dispatch that sent nothing says so in its failure, as Core reads any. */
  async function answered(sent: Sent): Promise<EnvironmentCallAttempt<Came>> {
    const { outcome, act } = sent;
    if (environmentNeedsPerson(undefined, outcome.failure)) return { came: sent, ok: false };
    const code = outcome.failure?.code ?? `${node}.${outcome.status}`;
    if ((outcome.status === "unknown" && outcome.commandId === undefined) || (outcome.failure === undefined && (outcome.status === "unknown" || outcome.status === "timed_out"))) {
      if (action!.returns !== "data" && !act.lasting && await environmentActLanded(context, act, input.signal) === "landed") return { came: sent, ok: true };
      return { came: sent, ok: false, failure: environmentLostAnswerFailure(code, act.lasting) };
    }
    if (outcome.status !== "succeeded") return { came: sent, ok: false, ...(outcome.failure === undefined ? {} : { failure: outcome.failure }) };
    if (action!.returns === "data" || act.lasting || !await environmentActChangedNothing(context, act, input.signal)) return { came: sent, ok: true };
    idle = { ...sent, code: `${node}.no_effect`, message: `The client says ${node} was done, and nothing in the ${environment.words.view} changed: treat it as having done nothing.` };
    return { came: idle, ok: false, failure: { category: "unexpected_state", code: `${node}.no_effect`, retryable: true, stage: "dispatch", effect: "unacted", certainNoEffect: true } };
  }

  function changedSince(sent: Sent, sessionId: string, view: EnvironmentView): boolean {
    return sessionId === sent.act.sessionId && view.settled && !environmentViewsUnchanged(rules, changes.mask(sessionId), sent.act.before, view, new Set());
  }

  async function answerOf(came: Sent, succeeded: boolean, lastingAct: "landed" | "uncertain" | undefined, ended: AutomationStudioFailureRecord | undefined): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
    const { act, outcome } = came;
    const now = store.latest(act.sessionId) ?? act.before;
    seen.push(now);
    const held = environmentClientHeldValues(environment, seen);
    const said = screenEnvironmentClientAnswer({ message: outcome.message, error: outcome.error, data: outcome.read === undefined ? outcome.payload.data : undefined, failure: outcome.failure }, held, `${node}.${outcome.status}`);
    const rows = succeeded && outcome.read !== undefined ? await environmentCallRows(context, input, act.sessionId, node, outcome.read, held) : undefined;
    const rendering = views.present({ projectId: input.projectId, flowId: input.flowId }, now);
    const uncertain = lastingAct === "uncertain";
    const message = uncertain ? `${node} was sent, and whether it took effect is not known. It was not made again, since making it twice could do it twice.` : came.message ?? said.message;
    const failure = uncertain ? environmentUncertainFailure(said.failure ?? ended) : said.failure ?? ended;
    const mutates = !(action!.returns === "data" && consequences.length === 0);
    const result: AutomationStudioLlmEvidenceToolExecutionResult = {
      ...answer(succeeded ? CODES.replayed : CODES.failed, {
        view: rendering.text,
        settled: rendering.settled,
        ...(rows?.evidence ?? (said.data === undefined ? {} : { data: said.data as JsonValue })),
        ...(succeeded ? {} : { ok: false, code: came.code ?? said.error ?? outcome.status, ...(message === undefined ? {} : { message }) })
      }),
      effectApplied: succeeded && mutates,
      ...(uncertain ? { resultReason: "outcome_uncertain" } : {}),
      stateDigests: { before: environmentStateDigest(context, origin?.sessionId ?? act.sessionId, origin?.view ?? act.before), after: environmentStateDigest(context, act.sessionId, now) },
      routeState: environmentRouteState(rules, now),
      ...(succeeded || failure === undefined ? {} : { failure })
    };
    if (environmentNeedsPerson(undefined, outcome.failure)) {
      const step = { node, parameters, consequences: [...consequences] };
      Object.assign(result, environmentPersonCall({ actionId: node, input: step, ranWith: step, effect: mutates ? "mutate" : "observe" }, said.failure, act.lasting));
    }
    return rows === undefined ? result : rows.attach(result);
  }
}

/** A step refused before anything was sent; `ready`, for a refusal that waiting may change. */
function refused(code: string, message: string, extra: JsonObject = {}, ready?: () => boolean): EnvironmentCallAttempt<Came> {
  const failure = environmentNotReadyFailure(code);
  return { came: { kind: "refused", answer: answer(CODES.failed, { ok: false, code, message, ...extra }) }, ok: false, ...(failure === undefined ? {} : { failure, ...(ready === undefined ? {} : { ready }) }) };
}

function answer(resultCode: string, evidence: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence, effectApplied: false, resultCode };
}

function record(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
}
