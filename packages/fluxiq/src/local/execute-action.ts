// Validates and executes one `server.execute_action` command against an embedded environment binding,
// screening secret values out of results and capturing/checking the updated environment view.

import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import {
  checkEnvironmentView,
  environmentHeldValues,
  environmentNodeParamSites,
  environmentParamsWith,
  environmentTextScreen,
  environmentViewWithoutSecrets,
  withoutEnvironmentSecretValues,
  type Environment,
  type EnvironmentHeldValues,
  type EnvironmentNode,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { LocalActionOutcome, LocalEnvironmentBinding } from "./types.ts";

const HOST_DID_NOTHING: NonNullable<ClientGatewayActionResult["failure"]> = Object.freeze({
  category: "action_failed",
  code: "environment_client.nothing_done",
  retryable: true,
  stage: "execution",
  effect: "unacted"
});

type ActionReport = Pick<ClientGatewayActionResult, "status" | "message" | "error" | "failure">;

/** Input command extracted from a `server.execute_action` message. */
export type LocalExecuteCommand = {
  commandId: string;
  actionType: string;
  parameters?: JsonObject;
  lasting?: unknown;
};

/** Output of executing one local environment action, including any newly captured view. */
export type LocalExecuteOutput = {
  result: ClientGatewayActionResult;
  captured?: EnvironmentView;
};

/** Validates `command` against `environment.actions`, invokes `perform`, captures/validates the view, and screens secrets. */
export async function executeLocalAction(
  environment: Environment,
  binding: Pick<LocalEnvironmentBinding, "capture" | "perform">,
  command: LocalExecuteCommand,
  previousCaptured: EnvironmentView | undefined
): Promise<LocalExecuteOutput> {
  const startedAt = Date.now();
  const { commandId, actionType, parameters, lasting } = command;
  if (typeof lasting !== "boolean") {
    return {
      result: refused(commandId, startedAt, "environment_client.lasting_missing", "The command did not say whether its action can make a lasting change.")
    };
  }
  const prefix = `${environment.id}.`;
  if (!actionType.startsWith(prefix)) {
    return {
      result: refused(commandId, startedAt, "environment.unknown_action", `${actionType} is not an action of ${environment.id}.`)
    };
  }
  const actionName = actionType.slice(prefix.length);
  if (!Object.hasOwn(environment.actions, actionName)) {
    return {
      result: refused(commandId, startedAt, "environment.unknown_action", `${actionType} is not an action of ${environment.id}.`)
    };
  }
  const action = environment.actions[actionName]!;
  const parsed = action.params.safeParse(parameters ?? {});
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ");
    return {
      result: refused(commandId, startedAt, "environment_client.invalid_params", detail || "Action parameters are invalid.")
    };
  }
  const { refs, params } = splitRefsAndParams(action, parsed.data as JsonObject);
  const givenSecrets = secretInputsForTarget(previousCaptured, refs, params);

  let outcome: LocalActionOutcome;
  try {
    outcome = await binding.perform(actionName, refs, params);
  } catch (error) {
    const held = heldValuesFrom([previousCaptured], givenSecrets);
    const rawMessage = error instanceof Error ? error.message : "The action failed.";
    const screened = environmentTextScreen(held, [rawMessage]).screened(rawMessage);
    return {
      result: {
        commandId,
        status: "failed",
        startedAt,
        completedAt: Date.now(),
        error: "environment_client.perform_failed",
        message: screened
      }
    };
  }

  const payload: JsonObject = {};
  if (outcome.data !== undefined) payload.data = withoutEnvironmentSecretValues(outcome.data);
  if (outcome.facts !== undefined) payload.facts = withoutEnvironmentSecretValues(outcome.facts) as JsonObject;

  let nextCaptured = previousCaptured;
  let report: ActionReport = {
    status: outcome.status ?? "succeeded",
    ...(outcome.message === undefined ? {} : { message: outcome.message }),
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    ...(outcome.status === "failed" && outcome.acted === false ? { failure: HOST_DID_NOTHING } : {})
  };

  if (action.returns !== "data" || outcome.view !== undefined) {
    try {
      const captured = outcome.view ?? (await binding.capture());
      nextCaptured = captured;
      const view = environmentViewWithoutSecrets(captured);
      const checked = checkEnvironmentView(environment, view);
      if (!checked.ok) {
        report = {
          status: "unknown",
          error: "environment_client.view_refused",
          message: checked.issues.map((issue) => `${issue.code} ${issue.message}`).join("; ")
        };
      } else {
        payload.view = view as unknown as JsonObject;
      }
    } catch (error) {
      report = {
        status: "unknown",
        error: "environment_client.capture_failed",
        message: error instanceof Error ? error.message : "The view could not be captured."
      };
    }
  }

  const held = heldValuesFrom([previousCaptured, nextCaptured], givenSecrets);
  const result: ClientGatewayActionResult = {
    commandId,
    ...report,
    startedAt,
    completedAt: Date.now(),
    payload
  };
  return {
    result: screenActionResult(result, held),
    ...(nextCaptured === undefined ? {} : { captured: nextCaptured })
  };
}

function splitRefsAndParams(
  action: Environment["actions"][string],
  validated: JsonObject
): { refs: Record<string, string>; params: JsonObject } {
  const sites = environmentNodeParamSites(action, validated);
  if (sites.length === 0) return { refs: {}, params: validated };
  const refs: Record<string, string> = {};
  const removals: Record<string, undefined> = {};
  for (const site of sites) {
    if (site.above || typeof site.value !== "string") continue;
    refs[site.path] = site.value;
    removals[site.path] = undefined;
  }
  const params = Object.keys(removals).length === 0 ? validated : environmentParamsWith(validated, removals);
  return { refs, params };
}

function refused(commandId: string, at: number, error: string, message: string): ClientGatewayActionResult {
  return {
    commandId,
    status: "failed",
    startedAt: at,
    completedAt: at,
    error,
    message,
    failure: { category: "graph_validation_or_unknown_node", code: error, retryable: false, stage: "dispatch", effect: "unacted" }
  };
}

function secretInputsForTarget(
  view: EnvironmentView | undefined,
  refs: Readonly<Record<string, string>>,
  params: JsonObject
): unknown[] {
  const aimed = new Set(Object.values(refs));
  if (aimed.size === 0) return [];
  const left: EnvironmentNode[] = [...(view?.nodes ?? [])];
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    if (aimed.has(node.ref) && node.secret !== undefined && node.secret.length > 0) {
      return Object.values(params);
    }
    for (const child of node.children ?? []) left.push(child);
  }
  return [];
}

function heldValuesFrom(views: readonly (EnvironmentView | undefined)[], given: readonly unknown[]): EnvironmentHeldValues {
  const values: unknown[] = [...given];
  const left: EnvironmentNode[] = views.flatMap((view) => view?.nodes ?? []);
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    const secret = new Set(Array.isArray(node.secret) ? node.secret : []);
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      if (secret.has(name)) values.push(value);
    }
    for (const child of node.children ?? []) left.push(child);
  }
  return environmentHeldValues(values);
}

function screenActionResult(result: ClientGatewayActionResult, held: EnvironmentHeldValues): ClientGatewayActionResult {
  const screen = environmentTextScreen(held, [result.message, result.error]);
  return {
    ...result,
    ...(typeof result.message === "string" ? { message: screen.screened(result.message) } : {}),
    ...(typeof result.error === "string" ? { error: screen.screened(result.error) } : {})
  };
}
