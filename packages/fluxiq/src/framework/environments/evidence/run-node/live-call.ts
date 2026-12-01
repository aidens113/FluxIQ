import { environmentActionNodeParams, type Environment, type EnvironmentAction, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributeValue, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentNodeIdentityValue, environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentActionDeclaration, environmentCallConsequences, EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentActionCommand, environmentSavedParameters } from "../../targets/index.ts";
import { environmentActionReply, environmentClientSession, environmentViewDigest } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import type { EnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { environmentNodeStatement } from "./statement.ts";

/** What stands in an answer's text for a ref or a value the model was never shown. */
const WITHHELD = "[withheld]";

/**
 * Runs one model call of `core.run_node` on an environment's node, now.
 * Everything that can refuse it does so before the client hears of it:
 * parameters the action's schema refuses, no single client, a node parameter
 * that is not an id, and every node id that is gone, was never shown, is
 * unknown, no longer reads as it was shown, or names a node that does not offer
 * the action. A node that changed is refused with the view as it now stands,
 * never moved to another target. A lasting call (the action's `lasting`,
 * `lastingAct` of this call, or what the model declared) asks Core's permission
 * gate first and does nothing unless permitted; after that wait every target is
 * found again in the client's newest view, and the call is refused if any is
 * gone or is no longer the node permitted. The client receives its own refs,
 * never an id.
 *
 * The answer carries the view as it now stands, rendered with the run's ids,
 * and the step as the Flow keeps it: the node `<environment>.<action>` with
 * each target as its identity record and the consequences it carries, so the
 * framework writes it into the draft as any library step. What the client's
 * answer says (its message and error) is read through the views this call
 * saw: any ref, and any attribute value the model is not shown, is withheld.
 */
export async function runEnvironmentLiveCall(context: EnvironmentCallContext, call: EnvironmentNodeCall, input: EnvironmentNodeCallScope): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, rules, store, port } = context;
  const action = environment.actions[call.actionName]!;
  const parsed = action.params.safeParse(call.params);
  if (!parsed.success) return environmentRefusal("environment.invalid_params", `The parameters do not fit ${call.node}.`, { issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`) });
  const params = parsed.data as JsonObject;
  const session = environmentClientSession(environment, store);
  if (!session.ok) return environmentRefusal(session.code, session.message);
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const before = environmentViewDigest(session.view);
  const seen: unknown[] = [session.view];
  const found = resolveTargets(context, scope, action, call, params, session.view);
  if (!found.ok) return found.refusal;
  let nodes = found.nodes;
  const attributes: Record<string, EnvironmentNodeAttributeMap> = {};
  for (const [name, node] of Object.entries(nodes)) attributes[name] = environmentNodeIdentityRecord(rules, node).attributes;
  const actionCall: EnvironmentActionCall = { action: call.actionName, params, nodes: attributes };
  let consequences: AutomationStudioActionConsequence[];
  try {
    consequences = environmentCallConsequences(environment, actionCall, call.declared);
  } catch (error) {
    if (error instanceof EnvironmentInvalidLastingActError) return environmentRefusal(error.code, error.message);
    throw error;
  }
  if (consequences.length > 0) {
    const verdict = await input.permission(environmentActionDeclaration(environment, actionCall, consequences));
    if (!verdict.permitted) return environmentRefusal("permission_required", `${call.node} needs permission to ${consequences.join(", ")}.`, { missing: [...verdict.missing], ...(verdict.declined ? { declined: true } : {}) });
    // A person may have taken minutes to answer, and the client may have moved on: act only on the targets permitted.
    const after = environmentClientSession(environment, store);
    if (!after.ok) return environmentRefusal(after.code, after.message);
    if (after.sessionId !== session.sessionId) return environmentRefusal("environment.client_changed", `The ${environment.title} client changed while permission was asked. Nothing was done.`);
    if (after.view !== session.view) {
      seen.push(after.view);
      const again = resolveTargets(context, scope, action, call, params, after.view);
      if (!again.ok) return again.refusal;
      for (const [name, node] of Object.entries(nodes)) {
        const now = again.nodes[name];
        if (!now || !sameIdentity(rules, node, now)) return changedRefusal(context, scope, after.view, name, String(params[name]));
      }
      nodes = again.nodes;
    }
  }
  const refs: JsonObject = { ...params };
  let ref: string | undefined;
  for (const [name, node] of Object.entries(nodes)) {
    refs[name] = node.ref;
    ref ??= node.ref;
  }
  const outcome = await port.execute(session.sessionId, environmentActionCommand(call.node, refs, ref));
  if (outcome.status === "unanswered") return { ...environmentRefusal(outcome.code, `The ${environment.title} client gave no answer.`), effectApplied: false };
  const answer = outcome.result;
  const result = environment.result(environmentActionReply(answer));
  if (result.view !== undefined) store.accept(session.sessionId, result.view);
  const now = store.latest(session.sessionId) ?? session.view;
  seen.push(now, answer.payload, result.view);
  const rendering = context.views.present(scope, now);
  const succeeded = result.status === "succeeded";
  const statement = environmentNodeStatement({ call, action, shownParams: params, savedParams: environmentSavedParameters(rules, action, params, nodes), consequences });
  const withhold = withholding(environment, seen);
  return {
    kind: "llm_evidence_tool_execution",
    evidence: {
      view: rendering.text,
      settled: rendering.settled,
      ...(result.data === undefined ? {} : { data: result.data as JsonValue }),
      ...(succeeded ? {} : { ok: false, code: withhold(result.error ?? result.status), ...(result.message === undefined ? {} : { message: withhold(result.message) }) })
    },
    effectApplied: succeeded && statement.effect === "mutate",
    resultCode: succeeded ? `${call.node}.done` : `${call.node}.${result.status}`,
    stateDigests: { before, after: environmentViewDigest(now) },
    ...(answer.failure === undefined ? {} : { failure: answer.failure }),
    draft: { ...statement, proposes: succeeded }
  };
}

type Targets = { ok: true; nodes: Record<string, EnvironmentNode> } | { ok: false; refusal: AutomationStudioLlmEvidenceToolExecutionResult };

/** Every node parameter's id against `view`. A value that is not an id is refused; a node that changed is refused with `view` shown. */
function resolveTargets(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, action: EnvironmentAction, call: EnvironmentNodeCall, params: JsonObject, view: EnvironmentView): Targets {
  const nodes: Record<string, EnvironmentNode> = {};
  for (const name of environmentActionNodeParams(action)) {
    const id = params[name];
    if (id === undefined) continue;
    if (typeof id !== "string") return { ok: false, refusal: environmentRefusal("environment.target_unsaved", `Parameter ${name} takes an id shown in the current ${context.environment.words.view}.`, { parameter: name }) };
    const named = context.views.resolve(scope, view, id, call.actionName);
    if (named.ok) {
      nodes[name] = named.node;
      continue;
    }
    if (named.code === "environment.node.changed") return { ok: false, refusal: changedRefusal(context, scope, view, name, id) };
    return { ok: false, refusal: environmentRefusal(named.code, named.message, { parameter: name }) };
  }
  return { ok: true, nodes };
}

/** The refusal of a node that is no longer the one shown under its id, with the view as it now stands, whose ids the model may name next. */
function changedRefusal(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, view: EnvironmentView, name: string, id: string): AutomationStudioLlmEvidenceToolExecutionResult {
  const rendering = context.views.present(scope, view);
  return environmentRefusal("environment.node.changed", `Node ${id} has changed since it was shown. Nothing was done; here is the ${context.environment.words.view} as it stands now.`, { parameter: name, view: rendering.text, settled: rendering.settled });
}

/** Whether two nodes are one identity: every attribute that forms an id or weighs in matching holds the same value on both. */
function sameIdentity(rules: EnvironmentNodeRules, left: EnvironmentNode, right: EnvironmentNode): boolean {
  const names = new Set([...rules.identity.idFrom, ...environmentNodeWeightedAttributes(rules.attributes).map(({ name }) => name)]);
  for (const name of names) if (canonical(environmentNodeIdentityValue(left, name)) !== canonical(environmentNodeIdentityValue(right, name))) return false;
  return true;
}

function canonical(value: EnvironmentNodeAttributeValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value !== "object" || Array.isArray(value)) return JSON.stringify(value);
  return JSON.stringify(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}

/**
 * Text as the model may read it, given what this call saw of the client (its
 * views, checked or not, and its answer's payload): every ref and every secret
 * value is withheld; so is every other attribute value the model is not shown,
 * unless the model is shown the same spelling elsewhere (a shown attribute's
 * value, or an action's name). Text is matched exactly; a number only where it
 * stands as a whole number.
 */
function withholding(environment: Environment, seen: readonly unknown[]): (text: string) => string {
  const always = new Set<string>();
  const hidden = new Set<string>();
  const shown = new Set<string>(Object.keys(environment.actions));
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!isRecord(value)) return;
    if (typeof value.ref === "string") always.add(value.ref);
    if (isRecord(value.attributes)) {
      const secret = Array.isArray(value.secret) ? value.secret : [];
      for (const [name, attribute] of Object.entries(value.attributes)) {
        spellings(attribute, secret.includes(name) ? always : environment.attributes[name]?.showToModel === true ? shown : hidden);
      }
    }
    if (Array.isArray(value.actions)) for (const name of value.actions) if (typeof name === "string") shown.add(name);
    for (const [key, nested] of Object.entries(value)) if (key !== "attributes" && key !== "ref") visit(nested);
  };
  for (const source of seen) visit(source);
  const withheld = [...new Set([...always, ...[...hidden].filter((spelling) => !shown.has(spelling))])].filter((spelling) => spelling !== "").sort((left, right) => right.length - left.length);
  return (text) => {
    let out = text;
    for (const spelling of withheld) {
      out = /^-?\d+(\.\d+)?$/u.test(spelling) ? out.replace(new RegExp(`(?<![\\d.])${spelling.replace(/[.-]/gu, "\\$&")}(?!\\d|\\.\\d)`, "gu"), WITHHELD) : out.split(spelling).join(WITHHELD);
    }
    return out;
  };
}

/** Every string and number inside an attribute value, as spelled; a boolean says one bit and is left as it is. */
function spellings(value: unknown, into: Set<string>): void {
  if (typeof value === "string") into.add(value);
  else if (typeof value === "number" && Number.isFinite(value)) into.add(String(value));
  else if (Array.isArray(value)) for (const item of value) spellings(item, into);
  else if (isRecord(value)) for (const item of Object.values(value)) spellings(item, into);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
