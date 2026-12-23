import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentNodeParamSites, environmentParamAt, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioEffectCheckResult } from "../../../../engine/automation/index.ts";
import { isAutomationStudioActionConsequence, type AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { AUTOMATION_STUDIO_NODE_REPLAY_KEY, AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentCallRunning, environmentLostReadFailure, environmentNotLandedFailure, environmentPersonFailure, environmentUncertainFailure } from "../../call-outcome/index.ts";
import { environmentClientHeldValues, environmentGivenSecrets, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentParametersWithoutRecordOutput } from "../../data/index.ts";
import { environmentUnfitCall, type EnvironmentDispatchOutcome } from "../../dispatch/index.ts";
import { environmentRouteState } from "../../host-runtime/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, environmentCallRefusal, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentAllowsUnsettled, resolveEnvironmentSavedTargets } from "../../targets/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentCallRows } from "./data-evidence.ts";
import { environmentMovedView } from "./draft-facts/index.ts";
import { environmentActEffect, environmentActLanded, EnvironmentSelfChanges, environmentStateDigest, environmentViewsDiffer, type EnvironmentMadeAct } from "./effect/index.ts";
import { environmentNeedsPerson, environmentPersonCall } from "./person/index.ts";
import { environmentNotReadyFailure, runEnvironmentCallWithRetries, type EnvironmentCallAttempt } from "./retries/index.ts";
import { environmentShownParameters } from "./shown-parameters.ts";

const CODES = AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES;
const CANNOT_SHOW = "The views cannot show whether it took effect.";

/** A step that was not sent, with its answer. */
type Refused = { kind: "refused"; answer: AutomationStudioLlmEvidenceToolExecutionResult };
/**
 * A step that was sent: the act, the refs it was made on, and what the dispatch answered. `code` and `message` are Core's own, where the answer's
 * are not what it came to; `unread` is an act that was done and whose data could not be read or kept; `note` is what the answer alone would not say.
 */
type Sent = { kind: "sent"; act: EnvironmentMadeAct; refs: ReadonlySet<string>; outcome: EnvironmentDispatchOutcome; code?: string; message?: string; unread?: true; note?: string };
type Came = Refused | Sent;

/**
 * A step of the draft run again by Core's test (`runtime/llm/node-tools/replay/`),
 * through the same `core.run_node` it was taken by. The step carries what the
 * Flow keeps (`ranWith`): each target as its identity record, so it is found
 * in the newest view by identity and run through the environment's no-model
 * dispatch, exactly as the saved Flow runs it.
 *
 * - `step` runs it. A call a live one could not be made as, declared
 *   consequences Core cannot read, an act class it does not know, or the
 *   environment's own check refuse it (`failed`), as they do a live call. A lasting step asks the permission gate first, once, as a
 *   live call does, and then the record of what the task did, where one stands
 *   behind the call (`admitAct`), once and before the first send. The targets are
 *   found again after that, and the dispatch acts only on the ones approved (the
 *   same client, each target the same identity) and only if they need no
 *   permission beyond what was asked; nothing waits between. It answers
 *   `replayed` when it was done, and `failed` otherwise.
 * - `verify` runs nothing: `verified` when every target is found, unambiguous
 *   and offering the action; `failed` with the reason otherwise.
 * - `reset` is refused as `reset_failed`: an environment declares no way to put
 *   its client back, and the environment never states a `from` to reset to.
 *
 * Both run under Core's one retry rule (`./retries/`), and what came of a step
 * is judged as a live call's is (`./effect/`, `./person/`): waited out on what
 * the client reports, a lost answer settled by looking, lasting or not, and made
 * again only where the look shows it did nothing, a lost read made again, an act that changed nothing failed, one the views cannot
 * judge standing as sent. A lasting act that was done and whose data cannot be
 * read is a failed step that was made.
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
  const resolvedActionName = actionName;
  const given = input.value.consequences;
  if (kind === "step" && given !== undefined && given !== null && (!Array.isArray(given) || !given.every(isAutomationStudioActionConsequence))) {
    return answer(CODES.failed, { ok: false, code: "environment.consequences_unreadable", message: `The consequences of ${node} must be a list of Core's consequence classes.` });
  }
  const declared: AutomationStudioActionConsequence[] = Array.isArray(given) ? given.filter(isAutomationStudioActionConsequence) : [];
  const parameters = environmentParametersWithoutRecordOutput(action, record(input.value.parameters) ?? {});
  const changes = EnvironmentSelfChanges.of(store, rules);
  const seen: unknown[] = [];
  const secrets: unknown[] = [];
  const undone = new Set<Came>();
  const acting = new Map<string, (left: EnvironmentView | undefined) => void>();
  let origin: { sessionId: string; view: EnvironmentView } | undefined;
  let consequences: AutomationStudioActionConsequence[] = [];
  let approved: { sessionId: string; targets: Record<string, EnvironmentNodeAttributeMap> } | undefined;
  let admitted = input.admitAct === undefined;
  let idle: Sent | undefined;
  let dispatched: Sent | undefined;
  const CANNOT_SHOW = `The client says ${node} was done, and the ${environment.words.view} cannot show whether it did anything.`;
  const unfit = kind === "step" ? environmentUnfitCall(environment, actionName, parameters, { declared: given }) : undefined;

  try {
    const ran = await runEnvironmentCallWithRetries<Came>({
      store,
      node,
      observes: action.returns === "data" || kind === "verify",
      consequences: () => consequences,
      attempt: () => attempt(actionName),
      settle,
      signal: input.signal
    });
    const { came, failure } = ran.last;
    if (came.kind === "refused") return failure === undefined || ran.last.ok ? came.answer : { ...came.answer, failure };
    return await answerOf(came, ran.last.ok || ran.lastingAct === "landed", failure);
  } finally {
    for (const [sessionId, over] of acting) over(store.latest(sessionId));
  }

  /** Whether a step nobody answered for was made, by looking. One that was not may still answer late, and is looked for once more before it is made again. */
  async function settle({ came }: EnvironmentCallAttempt<Came>): Promise<AutomationStudioEffectCheckResult> {
    if (came.kind !== "sent") return "unknown";
    const became = await environmentActLanded(context, came.act, input.signal);
    if (became === "not_landed") {
      undone.add(came);
      idle = came;
    }
    return became;
  }

  async function attempt(name: string): Promise<EnvironmentCallAttempt<Came>> {
    const session = environmentClientSession(environment, store);
    if (!session.ok) return refused(session.code, session.message, {}, () => environmentClientSession(environment, store).ok);
    const { sessionId, view } = session;
    seen.push(view);
    origin ??= { sessionId, view };
    const late = idle === undefined ? undefined : lateAnswer(idle, sessionId, view);
    if (late !== undefined) return late;
    if (!view.settled && !environmentAllowsUnsettled(name, action!)) {
      const rendering = views.present({ projectId: input.projectId, flowId: input.flowId }, store.latest(sessionId) ?? view);
      return refused("environment.view_not_settled", `The ${environment.words.view} has not settled yet.`, { view: rendering.text, settled: rendering.settled }, () => store.latest(sessionId)?.settled === true);
    }
    const resolved = resolveEnvironmentSavedTargets(rules, name, action!, view, parameters);
    if (!resolved.ok) {
      if (dispatched !== undefined && (resolved.code === "environment.target_not_found" || resolved.code === "environment.action_not_offered" || resolved.code === "environment.target_ambiguous")) {
        const lateDispatched = lateAnswer(dispatched, sessionId, view);
        if (lateDispatched !== undefined && lateDispatched.ok && lateDispatched.came.kind === "sent" && lateDispatched.came.note !== CANNOT_SHOW) return lateDispatched;
      }
      const rendering = views.present({ projectId: input.projectId, flowId: input.flowId }, store.latest(sessionId) ?? view);
      return refused(resolved.code, resolved.message, { parameter: resolved.parameter, view: rendering.text, settled: rendering.settled }, () => {
        const now = store.latest(sessionId);
        return now !== undefined && now !== view && (now.settled || environmentAllowsUnsettled(name, action!)) && resolveEnvironmentSavedTargets(rules, name, action!, now, parameters).ok;
      });
    }
    // If a non-data, non-lasting retry follows a dispatch whose effect was ambiguous/unknown or a target miss after a real view transition, accept once instead of acting again.
    const transitionAfterTargetMiss = dispatched !== undefined
      && (dispatched.outcome.failure?.category === "target_not_found" || dispatched.outcome.failure?.category === "target_ambiguous")
      && (environmentMovedView(environment, dispatched.act.before, view) || environmentViewsDiffer(rules, changes.mask(sessionId), dispatched.act.before, view, dispatched.refs) === "changed");
    if (dispatched !== undefined && !onlyReads() && !dispatched.act.lasting && (dispatched.outcome.failure?.effect !== "unacted" || transitionAfterTargetMiss)) {
      const lateDispatched = lateAnswer(dispatched, sessionId, view);
      if (lateDispatched !== undefined && lateDispatched.ok && lateDispatched.came.kind === "sent" && lateDispatched.came.note !== CANNOT_SHOW) return lateDispatched;
    }
    if (kind === "verify") return { came: { kind: "refused", answer: answer(CODES.verified, { ok: true, node, status: "verified" }) }, ok: true };
    if (unfit !== undefined) return refused(unfit.code, unfit.message);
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
        const verdict = await input.permission(environmentActionDeclaration(environment, call, needed, view));
        if (!verdict.permitted) return refused("permission_required", `${node} needs permission to ${needed.join(", ")}.`, { missing: [...verdict.missing], ...(verdict.declined ? { declined: true } : {}) });
      }
      consequences = needed;
      // The dispatch finds the targets again in the newest view: it acts only on the ones approved here, and only within what was asked.
      approved = { sessionId, targets: resolved.nodes };
    }
    if (!admitted) {
      const told = await input.admitAct!({ parameters, consequences });
      if (!told.admitted) return { came: { kind: "refused", answer: told.answer }, ok: false };
      admitted = true;
      // The record may have taken its time, and the client may have moved on: the targets are found again, as after a permission wait.
      return attempt(name);
    }
    if (!acting.has(sessionId)) acting.set(sessionId, changes.acting(sessionId));
    secrets.push(...environmentGivenSecrets(action!, resolved.parameters, view));
    const outcome = await dispatch({ outputId: node, parameters, consequences, approved, projectId: input.projectId, ...(input.signal === undefined ? {} : { signal: input.signal }) });
    seen.push(store.latest(sessionId));
    // The client's own refs, where each target stood: what it was acted on, for what changed since.
    const refs = new Set(environmentNodeParamSites(action!, parameters).flatMap(({ path }) => {
      const ref = environmentParamAt(resolved.parameters, path);
      return typeof ref === "string" ? [ref] : [];
    }));
    const sent: Sent = { kind: "sent", act: { sessionId, before: view, targets: resolved.nodes, lasting: consequences.length > 0 }, refs, outcome };
    dispatched = outcome.did === undefined || (outcome.did === "nothing" && (sent.act.lasting || action!.returns === "data")) ? undefined : sent;
    return await answered(sent);
  }

  /** What the dispatch answered of the step. A dispatch that sent nothing says so in its failure, as Core reads any. */
  async function answered(sent: Sent): Promise<EnvironmentCallAttempt<Came>> {
    const { outcome, act } = sent;
    if (environmentNeedsPerson(undefined, outcome.failure)) return { came: sent, ok: false };
    if (outcome.lost) {
      const came: Sent = environmentCallRunning(outcome.failure) ? { ...sent, act: { ...act, running: true } } : sent;
      return { came, ok: false, failure: onlyReads() ? environmentLostReadFailure(outcome.failure) : environmentUncertainFailure(outcome.failure) };
    }
    if (outcome.status !== "succeeded") {
      if (act.lasting && outcome.did === "acted") return { came: { ...sent, unread: true }, ok: true };
      if (!onlyReads() && !act.lasting && (outcome.failure?.category === "target_not_found" || outcome.failure?.category === "target_ambiguous")) {
        const current = store.latest(act.sessionId);
        if (current !== undefined && (environmentMovedView(environment, act.before, current) || environmentViewsDiffer(rules, changes.mask(act.sessionId), act.before, current, sent.refs) === "changed")) {
          const transitioned = lateAnswer(sent, act.sessionId, current);
          if (transitioned !== undefined && transitioned.ok) return transitioned;
        }
      }
      return unmade(sent);
    }
    if (action!.returns === "data" || (!act.lasting && environmentAllowsUnsettled(resolvedActionName, action!))) return { came: sent, ok: true };
    const effect = await environmentActEffect(context, act, input.signal);
    if (effect === "unknown") return { came: { ...sent, note: CANNOT_SHOW }, ok: true };
    if (act.lasting || action!.repeatable === true || effect === "changed") return { came: sent, ok: true };
    idle = { ...sent, code: `${node}.no_effect`, message: `The client says ${node} was done, and nothing in the ${environment.words.view} changed: treat it as having done nothing.` };
    return { came: idle, ok: false, failure: { category: "unexpected_state", code: `${node}.no_effect`, retryable: true, stage: "dispatch", effect: "unacted", certainNoEffect: true } };
  }

  /** A read that does nothing lasting does nothing at all. */
  function onlyReads(): boolean {
    return action!.returns === "data" && consequences.length === 0;
  }

  /** What the view now says of a step an earlier look showed did nothing: done, not known where only what changes by itself is otherwise, or no more than then. */
  function lateAnswer(sent: Sent, sessionId: string, view: EnvironmentView): EnvironmentCallAttempt<Came> | undefined {
    if (sessionId !== sent.act.sessionId || !view.settled) return undefined;
    const differ = environmentViewsDiffer(rules, changes.mask(sessionId), sent.act.before, view, sent.refs);
    if (differ === "same") return undefined;
    if (differ === "changed") return { came: sent, ok: true };
    const { code: _code, message: _message, ...came } = sent;
    if (sent.outcome.lost) return { came, ok: false, failure: environmentUncertainFailure(sent.outcome.failure) };
    return { came: { ...came, note: CANNOT_SHOW }, ok: true };
  }

  async function answerOf(sent: Sent, succeeded: boolean, ended: AutomationStudioFailureRecord | undefined): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
    let came = sent;
    const { act, outcome } = came;
    const now = store.latest(act.sessionId) ?? act.before;
    seen.push(now);
    const held = environmentClientHeldValues(seen, secrets);
    const said = screenEnvironmentClientAnswer({ message: outcome.message, error: outcome.error, failure: outcome.failure }, held, `${node}.${outcome.status}`);
    const rows = succeeded && came.unread === undefined && outcome.read !== undefined ? await environmentCallRows(context, input, act.sessionId, node, outcome.read, outcome.capture) : undefined;
    // Rows that cannot be kept are no answer to a read; a lasting act was still done, and its answer says so.
    if (rows?.unkept !== undefined) came = { ...came, unread: true, ...rows.unkept };
    const done = succeeded && came.unread === undefined;
    const rendering = views.present({ projectId: input.projectId, flowId: input.flowId }, now);
    const person = environmentNeedsPerson(undefined, outcome.failure);
    const uncertain = !succeeded && !person && !onlyReads() && !undone.has(sent) && (act.lasting || outcome.lost === true) && outcome.did !== undefined && outcome.did !== "nothing";
    const message = came.message ?? said.message;
    const note = uncertain ? `${node} was sent, and whether it took effect is not known. It was not made again, since making it twice could do it twice.` : came.note;
    const failure = rows?.unkept !== undefined ? UNKEPT : uncertain ? environmentUncertainFailure(said.failure ?? ended) : undone.has(sent) ? environmentNotLandedFailure(said.failure ?? ended) : outcome.lost ? ended : said.failure ?? ended;
    const mutates = !onlyReads();
    const result: AutomationStudioLlmEvidenceToolExecutionResult = {
      ...answer(done ? CODES.replayed : CODES.failed, {
        view: rendering.text,
        settled: rendering.settled,
        ...(rows?.evidence ?? (outcome.read !== undefined || outcome.payload.data === undefined ? {} : { data: outcome.payload.data })),
        ...(note === undefined ? {} : { note }),
        // Done, and its data unread: the step failed, and its act was made, so nothing here says it was refused.
        ...(came.unread === undefined ? {} : { ...(act.lasting ? {} : { ok: false }), code: came.code ?? said.error ?? outcome.status, ...(message === undefined ? {} : { message }) }),
        ...(succeeded ? {} : { ok: false, code: came.code ?? said.error ?? outcome.status, ...(message === undefined ? {} : { message }) })
      }),
      effectApplied: succeeded && mutates,
      ...(uncertain ? { resultReason: "outcome_uncertain" } : {}),
      stateDigests: { before: environmentStateDigest(context, origin?.sessionId ?? act.sessionId, origin?.view ?? act.before), after: environmentStateDigest(context, act.sessionId, now) },
      routeState: environmentRouteState(rules, now),
      ...(done || failure === undefined ? {} : { failure })
    };
    if (person) {
      const step = { node, consequences: [...consequences] };
      const shown = environmentShownParameters(context, actionName!, action!, parameters, now, rendering);
      Object.assign(result, environmentPersonCall({ actionId: node, input: { ...step, parameters: shown }, ranWith: { ...step, parameters }, effect: mutates ? "mutate" : "observe", replay: {} }, environmentPersonFailure(said.failure, outcome.did ?? "nothing", act.lasting), act.lasting));
    }
    return rows === undefined ? result : rows.attach(result);
  }
}

/** A read whose rows could not be kept. */
const UNKEPT: AutomationStudioFailureRecord = { category: "output_not_observed", code: "environment.data_capture_unwritten", retryable: false, stage: "confirmation" };

/** A step refused before anything was sent; `ready`, for a refusal that waiting may change. */
function refused(code: string, message: string, extra: JsonObject = {}, ready?: () => boolean): EnvironmentCallAttempt<Came> {
  const failure = environmentNotReadyFailure(code);
  return { came: { kind: "refused", answer: answer(CODES.failed, { ok: false, code, message, ...extra }) }, ok: false, ...(failure === undefined ? {} : { failure, ...(ready === undefined ? {} : { ready }) }) };
}

/** A step that was not done, or not known to be, with the record Core's retry rule reads. */
function unmade(came: Sent): EnvironmentCallAttempt<Came> {
  return { came, ok: false, ...(came.outcome.failure === undefined ? {} : { failure: came.outcome.failure }) };
}

function answer(resultCode: string, evidence: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence, effectApplied: false, resultCode };
}

function record(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
}
