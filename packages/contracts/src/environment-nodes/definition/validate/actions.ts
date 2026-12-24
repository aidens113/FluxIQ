import type { JsonObject } from "../../../core.ts";
import { FLUXNODE_ACT_CLASSES } from "../../../fluxnode/spec/index.ts";
import type { EnvironmentNodeAttributes } from "../../attributes/index.ts";
import { environmentActionInputSchema, type EnvironmentAction, type EnvironmentActions } from "../action/index.ts";
import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER } from "../../data/index.ts";
import { EnvironmentDefinitionError } from "../error/index.ts";
import { ENVIRONMENT_NAME } from "./name.ts";

const ENVIRONMENT_ACTION_TIMEOUT_MIN_MS = 1_000;
const ENVIRONMENT_ACTION_TIMEOUT_MAX_MS = 300_000;

/** Checks every action (name, description, params, returns, lasting, what it declares, where it is offered, what it reads, speculative, explorable, repeatable, timeoutMs) and returns a frozen copy. */
export function validateEnvironmentActions<A extends EnvironmentActions>(actions: A, attributes: EnvironmentNodeAttributes): Readonly<A> {
  const out: Record<string, EnvironmentAction> = {};
  for (const [name, action] of Object.entries(actions)) {
    if (!ENVIRONMENT_NAME.test(name)) {
      throw new EnvironmentDefinitionError("environment.invalid_action_name", `action name "${name}" must use lowercase letters, digits, "_" and "-".`);
    }
    if (typeof action !== "object" || action === null || typeof action.description !== "string" || action.description === "") {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} needs a description.`);
    }
    if ((action.params as { _def?: { typeName?: string } } | undefined)?._def?.typeName !== "ZodObject") {
      throw new EnvironmentDefinitionError("environment.invalid_params", `action ${name} params must be a zod object.`);
    }
    if (action.returns !== undefined && action.returns !== "view" && action.returns !== "data") {
      throw new EnvironmentDefinitionError("environment.invalid_returns", `action ${name} returns ${String(action.returns)}; use "view" or "data".`);
    }
    if (action.lasting !== undefined && !(FLUXNODE_ACT_CLASSES as readonly string[]).includes(action.lasting)) {
      throw new EnvironmentDefinitionError("environment.invalid_lasting", `action ${name} lasting ${String(action.lasting)}; use one of ${FLUXNODE_ACT_CLASSES.join(", ")}.`);
    }
    const schema = environmentActionInputSchema(action);
    if (action.returns === "data" && Object.hasOwn(schema.properties as Record<string, JsonObject>, ENVIRONMENT_RECORD_OUTPUT_PARAMETER)) {
      throw new EnvironmentDefinitionError("environment.invalid_params", `action ${name} returns data, so its saved step keeps "${ENVIRONMENT_RECORD_OUTPUT_PARAMETER}" for where its records go; name the parameter another way.`);
    }
    checkDeclaration(name, action, schema);
    const observes = action.returns === "data" && action.lasting === undefined && action.consequences === undefined;
    if (action.offeredOn !== undefined && (action.offeredOn !== "shown" || !observes)) {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} offeredOn ${String(action.offeredOn)}; only "shown", and only on an action that returns data and neither lasts nor declares consequences.`);
    }
    if (action.reads !== undefined) {
      const reads: unknown = action.reads;
      if (action.returns !== "data" || !Array.isArray(reads) || reads.length === 0 || !reads.every((read) => typeof read === "string" && Object.hasOwn(attributes, read))) {
        throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} reads must list declared attributes, on an action that returns data.`);
      }
    }
    if (action.speculative !== undefined && typeof action.speculative !== "boolean") {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} speculative must be a boolean.`);
    }
    if (action.explorable !== undefined && typeof action.explorable !== "boolean") {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} explorable must be a boolean.`);
    }
    if (action.explorable === true && action.lasting !== undefined) {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} cannot be both explorable and lasting (${action.lasting}); fail-closed exploration permits only non-lasting actions.`);
    }
    if (action.repeatable !== undefined && typeof action.repeatable !== "boolean") {
      throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} repeatable must be a boolean.`);
    }
    if (
      action.timeoutMs !== undefined &&
      (typeof action.timeoutMs !== "number" || !Number.isSafeInteger(action.timeoutMs) || action.timeoutMs < ENVIRONMENT_ACTION_TIMEOUT_MIN_MS || action.timeoutMs > ENVIRONMENT_ACTION_TIMEOUT_MAX_MS)
    ) {
      throw new EnvironmentDefinitionError(
        "environment.invalid_action",
        `action ${name} timeoutMs must be a safe integer between ${ENVIRONMENT_ACTION_TIMEOUT_MIN_MS} and ${ENVIRONMENT_ACTION_TIMEOUT_MAX_MS}.`
      );
    }
    out[name] = Object.freeze({ ...action });
  }
  return Object.freeze(out) as Readonly<A>;
}

/** What an action declares is always, or when one of its own boolean parameters is true. */
function checkDeclaration(name: string, action: EnvironmentAction, schema: JsonObject): void {
  const rule: unknown = action.consequences;
  if (rule === undefined || rule === "declared") return;
  const when = typeof rule === "object" && rule !== null && Object.keys(rule).length === 1 ? (rule as { declaredWhen?: unknown }).declaredWhen : undefined;
  const properties = schema.properties as Record<string, JsonObject>;
  if (typeof when !== "string" || !Object.hasOwn(properties, when) || properties[when]?.type !== "boolean") {
    throw new EnvironmentDefinitionError("environment.invalid_action", `action ${name} consequences must be "declared", or { declaredWhen } naming one of its boolean parameters.`);
  }
}
