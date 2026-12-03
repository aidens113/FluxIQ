import { projectAutomationStudioFailureControlRecord, type AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import { environmentParamAt, type EnvironmentActionCall, type EnvironmentActionResult, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentOtherData } from "../../data/index.ts";
import { environmentSameIdentity } from "../../dispatch/index.ts";
import { environmentRouteState } from "../../host-runtime/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, environmentCallRefusal, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentActionCommand, environmentCommandParameters, environmentSavedParameters } from "../../targets/index.ts";
import { environmentActionReply, environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentChangedRefusal } from "./changed-refusal.ts";
import { environmentActedOnItem } from "./draft-facts/index.ts";
import { environmentCallRows, readEnvironmentCallData, type EnvironmentCallData } from "./data-evidence.ts";
import { environmentActChangedNothing, environmentActLanded, environmentMaskBesides, EnvironmentSelfChanges, environmentStateDigest, environmentViewsUnchanged, environmentViewWithoutSelfChanges, type EnvironmentMadeAct } from "./effect/index.ts";
import { environmentNeedsPerson, environmentPersonCall } from "./person/index.ts";
import { resolveEnvironmentCallTargets } from "./resolve-targets.ts";
import { environmentLostAnswerFailure, environmentNotReadyFailure, environmentUncertainFailure, runEnvironmentCallWithRetries, type EnvironmentCallAttempt, type EnvironmentRetriedCall } from "./retries/index.ts";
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
  data?: EnvironmentCallData;
  /** What the call came to in Core's words, where the client's own are not it. */
  code?: string;
  message?: string;
  person?: true;
  /** Whether the act was made is not in the client's answer. */
  lost?: true;
  /** Nothing in the view changed: an act that does not last then did nothing, and a lasting one may have. */
  changedNothing?: true;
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
 * What came of it is read from the client's answer and its views (`./effect/`):
 * a lost answer is settled by looking, and a lasting act nothing settles is
 * never made again; an act that changed nothing did nothing. What only a person
 * can get past is the person's (`./person/`).
 *
 * The answer carries the view as it now stands, rendered with the run's ids,
 * and the step as the Flow keeps it: the node `<environment>.<action>` with
 * each target as its identity record and the consequences it carries, so the
 * framework writes it into the draft as any library step. Rows it read are shown
 * as a preview and captured whole (`./data-evidence.ts`). What the client's
 * answer says (its message, error, data and failure record) is screened
 * against every view this call saw (`screenEnvironmentClientAnswer`).
 */
export async function runEnvironmentLiveCall(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope & { signal?: AbortSignal }): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, store, port } = context;
  const action = environment.actions[call.actionName]!;
  const parsed = action.params.safeParse(call.params);
  if (!parsed.success) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`) });
  const params = parsed.data as JsonObject;
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const changes = EnvironmentSelfChanges.of(store, rules);
  const seen: unknown[] = [];
  const acting = new Map<string, (left: EnvironmentView | undefined) => void>();
  let origin: { sessionId: string; view: EnvironmentView } | undefined;
  let consequences: AutomationStudioActionConsequence[] = [];
  let approved: { sessionId: string; nodes: Record<string, EnvironmentNode> } | undefined;
  let idle: Sent | undefined;

  try {
    const ran = await runEnvironmentCallWithRetries<Came>({
      store,
      node: call.node,
      observes: action.returns === "data",
      consequences: () => consequences,
      attempt,
      settle: async ({ came }) => (came.kind === "sent" ? await environmentActLanded(context, came.act, input.signal) : "unknown"),
      signal: input.signal
    });
    const { came, failure } = ran.last;
    if (came.kind === "sent") return await answerOf(came, ran);
    return failure === undefined ? came.answer() : { ...came.answer(), failure };
  } finally {
    for (const [sessionId, over] of acting) over(store.latest(sessionId));
  }

  async function attempt(): Promise<EnvironmentCallAttempt<Came>> {
    const session = environmentClientSession(environment, store);
    if (!session.ok) return refused(environmentRefusal(session.code, session.message), () => environmentClientSession(environment, store).ok);
    const { sessionId, view } = session;
    seen.push(view);
    origin ??= { sessionId, view };
    // The act before this one may have answered late, in which case it is not made again.
    if (idle !== undefined && changedSince(idle, sessionId, view)) return { came: worked(idle), ok: true };
    if (approved !== undefined && approved.sessionId !== sessionId) return refused(environmentRefusal("environment.client_changed", `The ${environment.title} client changed while permission was asked. Nothing was done.`));
    if (!view.settled) return refused(environmentRefusal("environment.view_not_settled", `The ${environment.words.view} has not settled yet. Nothing was done.`), () => store.latest(sessionId)?.settled === true);
    const targets = resolveEnvironmentCallTargets(context, scope, action, call, params, view);
    if (!targets.ok) return refused(targets.refusal, () => {
      const now = store.latest(sessionId);
      return now !== undefined && now !== view && now.settled && resolveEnvironmentCallTargets(context, scope, action, call, params, now).ok;
    });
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
      const verdict = await input.permission(environmentActionDeclaration(environment, actionCall, needed.consequences));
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
    if (!acting.has(sessionId)) acting.set(sessionId, changes.acting(sessionId));
    const { parameters: refs, ref } = environmentCommandParameters(params, nodes);
    const sent: Sent = { kind: "sent", act: { sessionId, before: view, targets: actionCall.nodes, lasting: consequences.length > 0 }, nodes };
    const outcome = await port.execute(sessionId, environmentActionCommand(call.node, refs, ref));
    if (outcome.status === "unanswered") return await lostAnswer({ ...sent, code: outcome.code, message: `The ${environment.title} client gave no answer.` }, outcome.code);
    const result = environment.result(environmentActionReply(outcome.result));
    if (result.view !== undefined) store.accept(sessionId, result.view);
    seen.push(store.latest(sessionId), outcome.result.payload, result.view);
    return await answered({ ...sent, answer: outcome.result, result }, outcome.result, result, actionCall);
  }

  /** What the client's answer says of the call. */
  async function answered(sent: Sent, answer: ClientGatewayActionResult, result: EnvironmentActionResult, actionCall: EnvironmentActionCall): Promise<EnvironmentCallAttempt<Came>> {
    const failure = projectAutomationStudioFailureControlRecord(answer.failure);
    if (environmentNeedsPerson(result, failure)) return { came: { ...sent, person: true }, ok: false };
    if (result.status !== "succeeded") {
      if (failure === undefined && (result.status === "unknown" || result.status === "timed_out")) return await lostAnswer(sent, `${call.node}.${result.status}`);
      return { came: sent, ok: false, ...(failure === undefined ? {} : { failure }) };
    }
    if (action.returns === "data") {
      const data = await readEnvironmentCallData(context, input, sent.act.sessionId, answer, result.data);
      if (data.reading.status === "malformed") return unread(sent, "environment.data_malformed", `The data ${call.node} returned is not readable as rows: ${data.reading.issues.join("; ")}.`);
      if (data.reading.status === "capture_needed") return unread(sent, "environment.data_capture_unread", `The rows ${call.node} returned were streamed as a capture this run cannot read.`);
      return { came: { ...sent, data }, ok: true };
    }
    // A move that names where it goes did what it says wherever it lands, also where it already stood.
    if (!sent.act.lasting && environment.trace?.viewMove?.(actionCall) === "absolute") return { came: sent, ok: true };
    if (!await environmentActChangedNothing(context, sent.act, input.signal)) return { came: sent, ok: true };
    if (sent.act.lasting) return { came: { ...sent, changedNothing: true }, ok: true };
    const code = `${call.node}.no_effect`;
    idle = { ...sent, changedNothing: true, code, message: `The client says ${call.node} was done, and nothing in the ${environment.words.view} changed: treat it as having done nothing.` };
    return { came: idle, ok: false, failure: { category: "unexpected_state", code, retryable: true, stage: "dispatch", effect: "unacted", certainNoEffect: true } };
  }

  /** An answer that never came: an act that does not last is settled by looking now, and made again unless that shows it landed. */
  async function lostAnswer(sent: Sent, code: string): Promise<EnvironmentCallAttempt<Came>> {
    const came: Sent = { ...sent, lost: true };
    if (action.returns !== "data" && !sent.act.lasting && await environmentActLanded(context, sent.act, input.signal) === "landed") return { came: worked(came), ok: true };
    return { came, ok: false, failure: environmentLostAnswerFailure(code, sent.act.lasting) };
  }

  function changedSince(sent: Sent, sessionId: string, view: EnvironmentView): boolean {
    if (sessionId !== sent.act.sessionId || !view.settled) return false;
    return !environmentViewsUnchanged(rules, changes.mask(sessionId), sent.act.before, view, refsOf(sent));
  }

  async function answerOf(came: Sent, ran: EnvironmentRetriedCall<Came>): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
    const { sessionId, before } = came.act;
    const now = store.latest(sessionId) ?? before;
    seen.push(now);
    const result = came.result;
    const succeeded = ran.last.ok || ran.lastingAct === "landed";
    const resultCode = succeeded ? `${call.node}.done` : came.code ?? `${call.node}.${result?.status ?? "unknown"}`;
    const held = environmentClientHeldValues(environment, seen);
    const said = screenEnvironmentClientAnswer({ message: result?.message, error: result?.error, failure: came.answer?.failure }, held, resultCode);
    const reading = came.data?.reading;
    const rows = succeeded && reading?.status === "rows" ? await environmentCallRows(context, input, sessionId, call.node, reading.data, held, came.data?.streamed) : undefined;
    const other = result?.data === undefined || (reading === undefined ? action.returns === "data" : reading.status !== "other") ? undefined : environmentOtherData(rules, result.data, held, resultCode);
    const rendering = context.views.present(scope, now);
    const mask = environmentMaskBesides(changes.mask(sessionId), before, refsOf(came));
    const statement = environmentNodeStatement({
      call, action, shownParams: params, savedParams: environmentSavedParameters(rules, action, params, came.nodes), consequences,
      ...(rows === undefined ? {} : { data: rows.draft }),
      views: { before: environmentViewWithoutSelfChanges(before, mask), after: environmentViewWithoutSelfChanges(now, mask) }, environment, nodes: came.nodes
    });
    const item = environmentActedOnItem(environment, before, Object.values(came.nodes)[0], call.actionName);
    const message = came.message ?? said.message;
    const note = noteOf(came, ran);
    const failure = succeeded ? undefined : failureOf(came, ran, said.failure);
    const answer: AutomationStudioLlmEvidenceToolExecutionResult = {
      kind: "llm_evidence_tool_execution",
      evidence: {
        view: rendering.text,
        settled: rendering.settled,
        ...(item === undefined ? {} : { actedOnItem: item }),
        ...(rows?.evidence ?? (other === undefined ? {} : { data: other as JsonValue })),
        ...(succeeded ? {} : { ok: false, code: came.code ?? said.error ?? result?.status ?? "unknown", ...(message === undefined ? {} : { message }), ...(ran.attempts > 1 ? { attempts: ran.attempts } : {}) }),
        ...(note === undefined ? {} : { note })
      },
      effectApplied: succeeded,
      resultCode,
      ...(ran.lastingAct === "uncertain" ? { resultReason: "outcome_uncertain" } : {}),
      stateDigests: { before: environmentStateDigest(context, origin?.sessionId ?? sessionId, origin?.view ?? before), after: environmentStateDigest(context, sessionId, now) },
      routeState: environmentRouteState(rules, now),
      ...(failure === undefined ? {} : { failure }),
      draft: { ...statement, proposes: succeeded },
      ...(came.person ? environmentPersonCall(statement, said.failure, came.act.lasting) : {})
    };
    return rows === undefined ? answer : rows.attach(answer);
  }

  /** What the model is told beside the view, where the client's answer alone would mislead it. */
  function noteOf(came: Sent, ran: EnvironmentRetriedCall<Came>): string | undefined {
    const view = environment.words.view;
    if (ran.lastingAct === "uncertain") return `${call.node} was sent, and whether it took effect is not known. It was not made again. Read the ${view} for what it left before making it again.`;
    if (ran.lastingAct === "landed" || (ran.last.ok && came.lost)) return `The client's answer to ${call.node} did not come, and the ${view} shows it was done.`;
    if (ran.last.ok && came.changedNothing) return `The client says ${call.node} was done, and nothing in the ${view} changed. Check for what it left before making it again.`;
    return undefined;
  }
}

/** A refusal made before anything was sent; `ready`, for one that waiting may change. */
function refused(answer: AutomationStudioLlmEvidenceToolExecutionResult, ready?: () => boolean): EnvironmentCallAttempt<Came> {
  const failure = environmentNotReadyFailure(answer.resultCode ?? "");
  return { came: { kind: "refused", answer: () => answer }, ok: false, ...(failure === undefined ? {} : { failure, ...(ready === undefined ? {} : { ready }) }) };
}

function unread(sent: Sent, code: string, message: string): EnvironmentCallAttempt<Came> {
  return { came: { ...sent, code, message }, ok: false, failure: { category: "output_not_observed", code, retryable: false, stage: "confirmation" } };
}

/** An act that turned out done, whatever was said of it before. */
function worked(sent: Sent): Sent {
  const { changedNothing: _unchanged, message: _message, code: _code, ...came } = sent;
  return came;
}

function refsOf(sent: Sent): Set<string> {
  return new Set(Object.values(sent.nodes).map(({ ref }) => ref));
}

/** The failure Core reads of a call that did not work: the client's own, screened, or the attempt's; an uncertain act's says so. */
function failureOf(came: Sent, ran: EnvironmentRetriedCall<Came>, said: AutomationStudioFailureRecord | undefined): AutomationStudioFailureRecord | undefined {
  const failure = said ?? ran.last.failure;
  return ran.lastingAct === "uncertain" ? environmentUncertainFailure(failure) : failure;
}

/** The call as environment code sees it: each target's non-secret attributes. */
function callOf(context: EnvironmentCallContext, call: EnvironmentNodeCall, params: JsonObject, nodes: Record<string, EnvironmentNode>): EnvironmentActionCall {
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const [name, node] of Object.entries(nodes)) attributes[name] = environmentNodeIdentityRecord(context.rules, node).attributes;
  return { action: call.actionName, params, nodes: attributes };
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
