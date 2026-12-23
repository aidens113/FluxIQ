import { projectAutomationStudioFailureControlRecord, type AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER, environmentParamAt, type EnvironmentActionCall, type EnvironmentActionResult, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioEffectCheckResult } from "../../../../engine/automation/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { automationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { automationStudioExplicitSetting } from "../../../../runtime/run-settings/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentCallRunning, environmentLostReadFailure, environmentNotLandedFailure, environmentPersonFailure, environmentUncertainFailure, readEnvironmentCallOutcome, type EnvironmentCallDid, type EnvironmentCallReading } from "../../call-outcome/index.ts";
import { environmentClientHeldValues, environmentGivenSecrets, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentOtherData, environmentParametersWithoutRecordOutput, readEnvironmentAnswerData, type EnvironmentAnswerReading } from "../../data/index.ts";
import { environmentSameIdentity } from "../../dispatch/index.ts";
import { environmentRouteState } from "../../host-runtime/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, environmentCallRefusal, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentActionCommand, environmentAllowsUnsettled, environmentCommandParameters, environmentSavedParameters } from "../../targets/index.ts";
import { environmentActionReply, environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentChangedRefusal } from "./changed-refusal.ts";
import { environmentActedOnItem } from "./draft-facts/index.ts";
import { environmentCallRows } from "./data-evidence.ts";
import { environmentActEffect, environmentActLanded, environmentMaskBesides, EnvironmentSelfChanges, environmentStateDigest, environmentViewsDiffer, environmentViewWithoutSelfChanges, type EnvironmentMadeAct } from "./effect/index.ts";
import { environmentNeedsPerson, environmentPersonCall } from "./person/index.ts";
import { resolveEnvironmentCallTargets } from "./resolve-targets.ts";
import { environmentNotReadyFailure, refreshEnvironmentUnsettledView, runEnvironmentCallWithRetries, type EnvironmentCallAttempt, type EnvironmentRetriedCall } from "./retries/index.ts";
import { screenEnvironmentActionFacts } from "./screen-facts.ts";
import { environmentNodeStatement } from "./statement.ts";

/** A call that was never sent, with its answer as it is to be given. */
type Refused = { kind: "refused"; answer: () => AutomationStudioLlmEvidenceToolExecutionResult };

/** A call that was sent: the act, the targets it was made on, and what its client said of it (`answer` and `result` absent where it said nothing). */
type Sent = {
  kind: "sent";
  act: EnvironmentMadeAct;
  nodes: Record<string, EnvironmentNode>;
  answer?: ClientGatewayActionResult;
  result?: EnvironmentActionResult;
  data?: EnvironmentAnswerReading;
  /** What the call did, by its answer alone. */
  did: EnvironmentCallDid;
  /** What the call came to in Core's words, where the client's own are not it. */
  code?: string;
  message?: string;
  person?: true;
  /** Whether the act was made is not in the client's answer. */
  lost?: true;
  /** Nothing in the view changed: an act that does not last then did nothing, and a lasting one may have. */
  changedNothing?: true;
  /** The views cannot show whether the act did anything: it stands as sent. */
  effectUnknown?: true;
  /** The act was done, and what it answered with could not be read or kept. */
  unread?: { code: string; message: string };
};

type Came = Refused | Sent;

/**
 * Runs one model call of `core.run_node` on an environment's node, now, under
 * Core's one retry rule (`./retries/`). Everything that can refuse it does so
 * before the client hears of it: parameters the action's schema refuses, no
 * single client, a view that has not settled, a node parameter that is not an
 * id, every node id that is gone, was never shown, is unknown, no longer reads
 * as it was shown, or names a node that does not offer the action, and the
 * environment's own checks (`environmentCallRefusal`). A refusal that waiting
 * may change is waited out on what the client reports; any other stands at once.
 * A node that changed is refused with the view as it now stands, never moved to
 * another target. A lasting call (the action's `lasting`, `lastingAct` of this
 * call, or what the model declared) asks Core's permission gate first, once,
 * and does nothing unless permitted; after that wait, and before each attempt,
 * every target is found again in the client's newest view, and the call is
 * refused if any is gone, is no longer the node permitted, or would now do more
 * than was permitted (its consequences are worked out again from the target
 * found). The client receives its own refs, never an id.
 *
 * Where a record of what the task did stands behind the call (`admitAct`), that
 * record is asked once: after permission, with every target found, before the
 * first send, in the form the step is saved in. A call it refuses is answered as
 * it says and nothing is sent; a call whose targets never resolve never asks.
 * After it answers, the targets are found again and everything above is asked of
 * them, and from there to the send nothing waits.
 *
 * What came of it is read from the client's answer, in one place
 * (`readEnvironmentCallOutcome`), and from its views (`./effect/`): a call whose
 * answer was lost, lasting or not, is settled by looking, made again only where
 * the look shows it did nothing, and never while its client says it is running;
 * a lost read is made again; a lasting act nothing settles stays on the record; a lasting act that was done is done whatever its
 * answer holds, also data nobody can read; an act that changed nothing did
 * nothing, and one the views cannot judge stands as sent. A call refused before
 * it was sent is made again. What only a person can get past is the person's
 * (`./person/`).
 *
 * The answer carries the view as it now stands, rendered with the run's ids,
 * and the step as the Flow keeps it: the node `<environment>.<action>` with
 * each target as its identity record and the consequences it carries, so the
 * framework writes it into the draft as any library step. Rows it read are shown
 * as a preview and captured whole (`./data-evidence.ts`), and where they cannot
 * be kept the call says so beside them. What the client's
 * answer says (its message, error and failure record) is screened
 * against every view this call saw (`screenEnvironmentClientAnswer`).
 */
export async function runEnvironmentLiveCall(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope & { signal?: AbortSignal }): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, store, port } = context;
  const action = environment.actions[call.actionName]!;
  const hasRecordOutput = action.returns === "data" && Object.hasOwn(call.params, ENVIRONMENT_RECORD_OUTPUT_PARAMETER);
  const rawRecordOutput = hasRecordOutput ? call.params[ENVIRONMENT_RECORD_OUTPUT_PARAMETER] : undefined;
  if (hasRecordOutput && !isValidRecordOutput(rawRecordOutput)) {
    return environmentRefusal("environment.invalid_params", `The ${ENVIRONMENT_RECORD_OUTPUT_PARAMETER} parameter on ${call.node} must be an object with a non-empty datasetId and optional writeMode "append" or "replace".`);
  }
  const callerRecordOutput = rawRecordOutput as JsonObject | undefined;
  const parsed = action.params.safeParse(hasRecordOutput ? environmentParametersWithoutRecordOutput(action, call.params) : call.params);
  if (!parsed.success) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`) });
  const params = parsed.data as JsonObject;
  const shownParams: JsonObject = callerRecordOutput === undefined ? params : { ...params, [ENVIRONMENT_RECORD_OUTPUT_PARAMETER]: callerRecordOutput };
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const changes = EnvironmentSelfChanges.of(store, rules);
  const seen: unknown[] = [];
  const secrets: unknown[] = [];
  const undone = new Set<Came>();
  const acting = new Map<string, (left: EnvironmentView | undefined) => void>();
  let origin: { sessionId: string; view: EnvironmentView } | undefined;
  let consequences: AutomationStudioActionConsequence[] = [];
  let approved: { sessionId: string; nodes: Record<string, EnvironmentNode> } | undefined;
  let admitted = input.admitAct === undefined;
  let idle: Sent | undefined;
  let dispatched: Sent | undefined;
  let waitedUnsettled = false;
  let refreshedUnsettled = false;

  try {
    const ran = await runEnvironmentCallWithRetries<Came>({
      store,
      node: call.node,
      observes: action.returns === "data",
      consequences: () => consequences,
      attempt,
      settle,
      signal: input.signal
    });
    const { came, failure } = ran.last;
    if (came.kind === "sent") return await answerOf(came, ran);
    return failure === undefined ? came.answer() : { ...came.answer(), failure };
  } finally {
    for (const [sessionId, over] of acting) over(store.latest(sessionId));
  }

  /** Whether a call nobody answered for was made, by looking. One that was not may still answer late, and is looked for once more before it is made again. */
  async function settle({ came }: EnvironmentCallAttempt<Came>): Promise<AutomationStudioEffectCheckResult> {
    if (came.kind !== "sent") return "unknown";
    const became = await environmentActLanded(context, came.act, input.signal);
    if (became === "not_landed") {
      undone.add(came);
      idle = came;
    }
    return became;
  }

  async function attempt(): Promise<EnvironmentCallAttempt<Came>> {
    const initial = environmentClientSession(environment, store);
    if (!initial.ok) return refused(environmentRefusal(initial.code, initial.message), () => environmentClientSession(environment, store).ok);
    let { sessionId, view } = initial;
    seen.push(view);
    origin ??= { sessionId, view };
    // The act before this one may have answered late, in which case it is not made again.
    const late = idle === undefined ? undefined : lateAnswer(idle, sessionId, view);
    if (late !== undefined) return late;
    if (approved !== undefined && approved.sessionId !== sessionId) return refused(environmentRefusal("environment.client_changed", `The ${environment.title} client changed while permission was asked. Nothing was done.`));
    if (!view.settled && !environmentAllowsUnsettled(call.actionName, action)) {
      if (waitedUnsettled && !refreshedUnsettled) {
        refreshedUnsettled = true;
        await refreshEnvironmentUnsettledView(context, sessionId, seen, input.signal);
        const refreshed = environmentClientSession(environment, store);
        if (!refreshed.ok) return refused(environmentRefusal(refreshed.code, refreshed.message), () => environmentClientSession(environment, store).ok);
        sessionId = refreshed.sessionId;
        view = refreshed.view;
        const lateAfterRefresh = idle === undefined ? undefined : lateAnswer(idle, sessionId, view);
        if (lateAfterRefresh !== undefined) return lateAfterRefresh;
        if (approved !== undefined && approved.sessionId !== sessionId) return refused(environmentRefusal("environment.client_changed", `The ${environment.title} client changed while permission was asked. Nothing was done.`));
      }
      if (!view.settled) {
        waitedUnsettled = true;
        return refusedLazy("environment.view_not_settled", () => {
          const current = store.latest(sessionId) ?? view;
          const rendering = context.views.present(scope, current);
          return environmentRefusal("environment.view_not_settled", `The ${environment.words.view} has not settled yet. Nothing was done.`, { view: rendering.text, settled: rendering.settled });
        }, () => store.latest(sessionId)?.settled === true);
      }
    }
    const targets = resolveEnvironmentCallTargets(context, scope, action, call, params, view);
    if (!targets.ok) {
      const targetCode = targets.refusal.resultCode ?? "";
      if (dispatched !== undefined && (targetCode === "environment.node.changed" || targetCode === "environment.node.gone" || targetCode === "environment.target_not_found" || targetCode === "environment.action_not_offered")) {
        const lateDispatched = lateAnswer(dispatched, sessionId, view);
        if (lateDispatched !== undefined && lateDispatched.ok && lateDispatched.came.kind === "sent" && !lateDispatched.came.effectUnknown) return lateDispatched;
      }
      return refusedLazy(targetCode, () => {
        const current = store.latest(sessionId);
        if (current === undefined || current === view) return targets.refusal;
        const latest = resolveEnvironmentCallTargets(context, scope, action, call, params, current);
        return latest.ok ? targets.refusal : latest.refusal;
      }, () => {
        const now = store.latest(sessionId);
        return now !== undefined && now !== view && (now.settled || environmentAllowsUnsettled(call.actionName, action)) && resolveEnvironmentCallTargets(context, scope, action, call, params, now).ok;
      });
    }
    const nodes = targets.nodes;
    for (const [name, node] of Object.entries(approved?.nodes ?? {})) {
      const now = nodes[name];
      if (!now || !environmentSameIdentity(rules, node, now)) return refused(environmentChangedRefusal(context, scope, view, name, String(environmentParamAt(params, name))));
    }
    const actionCall = callOf(context, call, params, nodes);
    const refusal = environmentCallRefusal(context, actionCall, view);
    if (refusal) return refused(environmentRefusal(refusal.code, refusal.message));
    // What `lastingAct` says may rest on attributes identity does not compare, so it is asked of the targets each attempt found.
    const needed = consequencesOf(context, actionCall, call);
    if (!needed.ok) return refused(needed.refusal);
    if (approved === undefined && needed.consequences.length > 0) {
      const verdict = await input.permission(environmentActionDeclaration(environment, actionCall, needed.consequences, view));
      if (!verdict.permitted) return refused(environmentRefusal("permission_required", `${call.node} needs permission to ${needed.consequences.join(", ")}.`, { missing: [...verdict.missing], ...(verdict.declined ? { declined: true } : {}) }));
      // A person may have taken minutes to answer, and the client may have moved on: act only on the targets permitted.
      approved = { sessionId, nodes };
      consequences = needed.consequences;
      return attempt();
    }
    const more = needed.consequences.filter((consequence) => !consequences.includes(consequence));
    if (more.length > 0) {
      const rendering = context.views.present(scope, view);
      return refused(environmentRefusal("environment.consequences_changed", `${call.node} would now also ${more.join(", ")}, which was not permitted. Nothing was done; here is the ${environment.words.view} as it stands now.`, { view: rendering.text, settled: rendering.settled }));
    }
    if (!admitted) {
      const told = await input.admitAct!({ parameters: environmentSavedParameters(rules, action, params, nodes), consequences });
      if (!told.admitted) return { came: { kind: "refused", answer: () => told.answer }, ok: false };
      admitted = true;
      // The record may have taken its time, and the client may have moved on: the targets are found again, as after a permission wait.
      return attempt();
    }
    if (!acting.has(sessionId)) acting.set(sessionId, changes.acting(sessionId));
    const { parameters: refs, ref } = environmentCommandParameters(params, nodes);
    const sent: Sent = { kind: "sent", act: { sessionId, before: view, targets: actionCall.nodes, lasting: consequences.length > 0 }, nodes, did: "unknown" };
    secrets.push(...environmentGivenSecrets(action, refs, view));
    const timeoutMs = action.timeoutMs ?? (automationStudioExplicitSetting<number>("deadlines.actionTimeoutMs") ?? automationStudioRunOverrides()?.deadlines?.actionTimeoutMs);
    const outcome = await port.execute(sessionId, environmentActionCommand(call.node, refs, ref, sent.act.lasting, timeoutMs));
    if (outcome.status !== "answered") {
      dispatched = outcome.status === "refused_unsent" ? undefined : sent;
      const reading = readEnvironmentCallOutcome(call.node, { consequences, outcome });
      if (outcome.status === "unanswered") return lostAnswer({ ...sent, did: reading.did, code: outcome.code, message: `The ${environment.title} client gave no answer.` }, reading);
      return unmade({ ...sent, did: reading.did, code: outcome.code, message: `${call.node} was not sent to the ${environment.title} client. Nothing was done.` }, reading);
    }
    const result = environment.result(environmentActionReply(outcome.result));
    if (result.view !== undefined) store.accept(sessionId, result.view);
    seen.push(store.latest(sessionId), outcome.result.payload, result.view);
    const reading = readEnvironmentCallOutcome(call.node, { consequences, outcome, result });
    dispatched = reading.did === "nothing" && (sent.act.lasting || action.returns === "data") ? undefined : sent;
    return await answered({ ...sent, answer: outcome.result, result, did: reading.did }, reading, outcome.result, result, actionCall);
  }

  /** What the client's answer says of the call. */
  async function answered(sent: Sent, read: EnvironmentCallReading, answer: ClientGatewayActionResult, result: EnvironmentActionResult, actionCall: EnvironmentActionCall): Promise<EnvironmentCallAttempt<Came>> {
    if (environmentNeedsPerson(result, projectAutomationStudioFailureControlRecord(answer.failure))) return { came: { ...sent, person: true }, ok: false };
    if (read.lost) return lostAnswer(sent, read);
    if (read.did !== "acted") return unmade(sent, read);
    if (action.returns === "data") {
      const data = await readEnvironmentAnswerData(context, { node: call.node, payload: answer.payload, data: result.data }, { projectId: () => input.projectId, signal: input.signal });
      if (data.status === "unread") return unread(sent, data.code, data.message);
      return { came: { ...sent, data }, ok: true };
    }
    // A move that names where it goes did what it says wherever it lands, also where it already stood; a wait that succeeded did what it waited for even on an unsettled or already-ready view.
    if (!sent.act.lasting && (environment.trace?.viewMove?.(actionCall) === "absolute" || environmentAllowsUnsettled(call.actionName, action))) return { came: sent, ok: true };
    const effect = await environmentActEffect(context, sent.act, input.signal);
    if (effect === "changed") return { came: sent, ok: true };
    if (effect === "unknown") return { came: { ...sent, effectUnknown: true }, ok: true };
    if (sent.act.lasting || action.repeatable === true) return { came: { ...sent, changedNothing: true }, ok: true };
    const code = `${call.node}.no_effect`;
    idle = { ...sent, changedNothing: true, code, message: `The client says ${call.node} was done, and nothing in the ${environment.words.view} changed: treat it as having done nothing.` };
    return { came: idle, ok: false, failure: { category: "unexpected_state", code, retryable: true, stage: "dispatch", effect: "unacted", certainNoEffect: true } };
  }

  /** An answer that never came: a read is made again, and anything else is settled by looking (`settle`). */
  function lostAnswer(sent: Sent, read: EnvironmentCallReading): EnvironmentCallAttempt<Came> {
    const running = environmentCallRunning(read.failure);
    const came: Sent = { ...sent, lost: true, ...(running ? { act: { ...sent.act, running: true } } : {}) };
    return onlyReads(came) ? unmade(came, { ...read, failure: environmentLostReadFailure(read.failure) }) : unmade(came, read);
  }

  /** A read that does nothing lasting does nothing at all. */
  function onlyReads(sent: Sent): boolean {
    return action.returns === "data" && !sent.act.lasting;
  }

  /** What the view now says of an act an earlier look showed did nothing: done, not known where only what changes by itself is otherwise, or no more than then. */
  function lateAnswer(sent: Sent, sessionId: string, view: EnvironmentView): EnvironmentCallAttempt<Came> | undefined {
    if (sessionId !== sent.act.sessionId || !view.settled) return undefined;
    const differ = environmentViewsDiffer(rules, changes.mask(sessionId), sent.act.before, view, refsOf(sent));
    if (differ === "same") return undefined;
    if (differ === "changed") return { came: worked(sent), ok: true };
    if (sent.lost) return { came: worked(sent), ok: false, failure: environmentUncertainFailure(projectAutomationStudioFailureControlRecord(sent.answer?.failure)) };
    return { came: { ...worked(sent), effectUnknown: true }, ok: true };
  }

  async function answerOf(sent: Sent, ran: EnvironmentRetriedCall<Came>): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
    let came: Sent = undone.has(sent) ? { ...sent, did: "nothing" } : sent;
    const { before } = came.act;
    // Where the client now stands: the session the act went on, or, where that session is gone and the client came back
    // on another (t1142), the one it came back on. Shown the view of a session that is gone, the model reads a client that
    // stands before the act it made.
    const sessionId = store.latest(came.act.sessionId) === undefined ? cameBackOn() ?? came.act.sessionId : came.act.sessionId;
    const now = store.latest(sessionId) ?? before;
    seen.push(now);
    const result = came.result;
    const made = ran.last.ok || ran.lastingAct === "landed";
    const held = environmentClientHeldValues(seen, secrets);
    const reading = came.data;
    const rows = made && reading?.status === "rows" ? await environmentCallRows(context, input, sessionId, call.node, reading.data, reading.capture, callerRecordOutput) : undefined;
    // Rows that cannot be kept are no answer to a read; a lasting act was still done, and its answer says so.
    if (rows?.unkept !== undefined) came = came.act.lasting ? { ...came, unread: rows.unkept } : { ...came, ...rows.unkept };
    const succeeded = made && (rows?.unkept === undefined || came.act.lasting);
    const resultCode = succeeded ? `${call.node}.done` : came.code ?? `${call.node}.${result?.status ?? "unknown"}`;
    const said = screenEnvironmentClientAnswer({ message: result?.message, error: result?.error, failure: came.answer?.failure }, held, resultCode);
    const other = result?.data === undefined || (reading === undefined ? action.returns === "data" : reading.status !== "other") ? undefined : environmentOtherData(rules, result.data);
    const facts = succeeded && came.answer?.status === "succeeded" && result?.status === "succeeded"
      ? screenEnvironmentActionFacts(context, came.answer.payload?.facts, held)
      : undefined;
    const rendering = context.views.present(scope, now);
    const mask = environmentMaskBesides(changes.mask(sessionId), before, refsOf(came));
    const uncertain = !onlyReads(came) && uncertainOf(came, succeeded);
    const views = { before: environmentViewWithoutSelfChanges(before, mask), after: environmentViewWithoutSelfChanges(now, mask) };
    const statement = environmentNodeStatement({
      call, action, shownParams, savedParams: environmentSavedParameters(rules, action, params, came.nodes), consequences,
      ...(rows === undefined ? {} : { data: rows.draft }),
      views, environment, nodes: came.nodes
    });
    const item = environmentActedOnItem(environment, before, Object.values(came.nodes)[0], call.actionName);
    const message = came.message ?? said.message;
    const note = noteOf(came, ran, uncertain);
    const failure = succeeded ? undefined : rows?.unkept !== undefined ? unreadFailure(rows.unkept.code) : failureOf(came, said.failure ?? ran.last.failure, ran.last.failure, uncertain);
    const answer: AutomationStudioLlmEvidenceToolExecutionResult = {
      kind: "llm_evidence_tool_execution",
      evidence: {
        view: rendering.text,
        settled: rendering.settled,
        ...(item === undefined ? {} : { actedOnItem: item }),
        ...(rows?.evidence ?? (other === undefined ? {} : { data: other as JsonValue })),
        ...(facts === undefined ? {} : { facts }),
        ...(succeeded && came.unread !== undefined ? { unread: { ...came.unread } } : {}),
        ...(succeeded ? {} : { ok: false, code: came.code ?? said.error ?? result?.status ?? "unknown", ...(message === undefined ? {} : { message }), ...(ran.attempts > 1 ? { attempts: ran.attempts } : {}) }),
        ...(note === undefined ? {} : { note })
      },
      effectApplied: succeeded,
      resultCode,
      ...(uncertain ? { resultReason: "outcome_uncertain" } : {}),
      stateDigests: { before: environmentStateDigest(context, origin?.sessionId ?? sessionId, origin?.view ?? before), after: environmentStateDigest(context, sessionId, now) },
      routeState: environmentRouteState(rules, now),
      ...(failure === undefined ? {} : { failure }),
      draft: { ...statement, proposes: succeeded },
      ...(came.person ? environmentPersonCall(statement, environmentPersonFailure(said.failure, came.did, came.act.lasting), came.act.lasting) : {})
    };
    return rows === undefined ? answer : rows.attach(answer);
  }

  /** The session the run's client is on now, where there is one to choose without guessing. */
  function cameBackOn(): string | undefined {
    const session = environmentClientSession(environment, store);
    return session.ok ? session.sessionId : undefined;
  }

  /** The failure a call that did not work leaves. What a client said of a call whose answer was lost is not it. */
  function failureOf(came: Sent, said: AutomationStudioFailureRecord | undefined, left: AutomationStudioFailureRecord | undefined, uncertain: boolean): AutomationStudioFailureRecord | undefined {
    if (uncertain) return environmentUncertainFailure(said);
    if (came.lost === undefined) return said;
    return onlyReads(came) ? left : environmentNotLandedFailure(said);
  }

  /** What the model is told beside the view, where the client's answer alone would mislead it. */
  function noteOf(came: Sent, ran: EnvironmentRetriedCall<Came>, uncertain: boolean): string | undefined {
    const view = environment.words.view;
    if (uncertain && came.act.running) return `${call.node} was sent, and its client says it is still running. It was not made again. Read the ${view} for what it left before making it again.`;
    if (uncertain) return `${call.node} was sent, and whether it took effect is not known. It was not made again. Read the ${view} for what it left before making it again.`;
    if (ran.lastingAct === "landed" || (ran.last.ok && came.lost)) return `The client's answer to ${call.node} did not come, and the ${view} shows it was done.`;
    if (ran.last.ok && came.unread !== undefined) return `${call.node} was done. ${came.unread.message} It was not made again, since making it twice could do it twice.`;
    if (ran.last.ok && came.effectUnknown) return `The client says ${call.node} was done, and the ${view} cannot show whether it did anything. It was not made again. Check for what it left before making it again.`;
    if (ran.last.ok && came.changedNothing && (came.act.lasting || action.repeatable !== true)) return `The client says ${call.node} was done, and nothing in the ${view} changed. Check for what it left before making it again.`;
    return undefined;
  }
}

/** A refusal made before anything was sent; `ready`, for one that waiting may change. */
function refused(answer: AutomationStudioLlmEvidenceToolExecutionResult, ready?: () => boolean): EnvironmentCallAttempt<Came> {
  return refusedLazy(answer.resultCode ?? "", () => answer, ready);
}

/** A refusal whose payload (such as the newest view after waits) resolves once the attempt settles. */
function refusedLazy(code: string, answer: () => AutomationStudioLlmEvidenceToolExecutionResult, ready?: () => boolean): EnvironmentCallAttempt<Came> {
  const failure = environmentNotReadyFailure(code);
  return { came: { kind: "refused", answer }, ok: false, ...(failure === undefined ? {} : { failure, ...(ready === undefined ? {} : { ready }) }) };
}

/** A call that was not done, or not known to be, with the record Core's retry rule reads. */
function unmade(came: Sent, read: EnvironmentCallReading): EnvironmentCallAttempt<Came> {
  return { came, ok: false, ...(read.failure === undefined ? {} : { failure: read.failure }) };
}

/** An answer whose data cannot be read: a read failed, and a lasting act was still done, so it is not made again for its data. */
function unread(sent: Sent, code: string, message: string): EnvironmentCallAttempt<Came> {
  if (sent.act.lasting) return { came: { ...sent, unread: { code, message } }, ok: true };
  return { came: { ...sent, code, message }, ok: false, failure: unreadFailure(code) };
}

/** A call that was answered, and whose data is not in hand. */
function unreadFailure(code: string): AutomationStudioFailureRecord {
  return { category: "output_not_observed", code, retryable: false, stage: "confirmation" };
}

/** An act that turned out done, whatever was said of it before. */
function worked(sent: Sent): Sent {
  const { changedNothing: _unchanged, effectUnknown: _unknown, message: _message, code: _code, ...came } = sent;
  return came;
}

function refsOf(sent: Sent): Set<string> {
  return new Set(Object.values(sent.nodes).map(({ ref }) => ref));
}

/** Whether an act that did not answer as done may have been made all the same: it lasts, or its answer was lost; nothing settled it, and its answer does not say it did nothing. What only a person can get past says so in its own failure. */
function uncertainOf(came: Sent, succeeded: boolean): boolean {
  return !succeeded && came.person === undefined && (came.act.lasting || came.lost === true) && came.did !== "nothing";
}

/** The call as environment code sees it: each target's non-secret attributes. */
function callOf(context: EnvironmentCallContext, call: EnvironmentNodeCall, params: JsonObject, nodes: Record<string, EnvironmentNode>): EnvironmentActionCall {
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const [name, node] of Object.entries(nodes)) attributes[name] = environmentNodeIdentityRecord(context.rules, node).attributes;
  return { action: call.actionName, params, nodes: attributes };
}

function isValidRecordOutput(value: unknown): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as JsonObject;
  if (record.datasetId !== undefined && (typeof record.datasetId !== "string" || !record.datasetId.trim())) return false;
  if (record.writeMode !== undefined && record.writeMode !== "append" && record.writeMode !== "replace") return false;
  if (record.purpose !== undefined && record.purpose !== "answer" && record.purpose !== "result" && record.purpose !== "intermediate") return false;
  return true;
}

type Consequences = { ok: true; consequences: AutomationStudioActionConsequence[] } | { ok: false; refusal: AutomationStudioLlmEvidenceToolExecutionResult };

/** What the call would lastingly do, or its refusal when an act class is one Core does not know. */
function consequencesOf(context: EnvironmentCallContext, actionCall: EnvironmentActionCall, call: EnvironmentNodeCall): Consequences {
  try {
    return { ok: true, consequences: environmentCallConsequences(context.environment, actionCall, call.declared) };
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return { ok: false, refusal: environmentRefusal(error.code, error.message) };
    throw error;
  }
}
