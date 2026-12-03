// A request to run a FluxNode (plan, N5-N9): an inline spec or a registered name, the
// inputs, any option overrides, and the caller's correlation id and idempotency key.
// A waiting or budget-out run continues from its resume handle instead.

import { z } from "zod";
import { dataPipelineSchema } from "../data/index.ts";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { fluxNodeNameSchema } from "../flow/index.ts";
import { parseWithZod, type FluxNodeParseResult } from "../issue/index.ts";
import { jsonObjectSchema } from "../json/index.ts";
import { fluxNodeOverridesSchema } from "../overrides/index.ts";
import { FLUXNODE_PIPELINE_OVERRIDES_MESSAGE as PIPELINE_OVERRIDES } from "./pipeline-overrides-message.ts";
import { fluxNodeOptionsSchema, fluxNodeSpecSchema } from "../spec/index.ts";
import { checkFluxNodeRunInputs } from "./inputs-check.ts";
import { fluxNodeRunContextSchema } from "./context.ts";
import { fluxNodeRunFlowSchema } from "./flow-target.ts";
import { fluxNodeResumeHandleSchema } from "./result.ts";

/**
 * Exactly one of:
 *
 * - `spec`: the FluxNode itself, registered on the way if it is new;
 * - `name`: a registered FluxNode, at its latest spec or at `specHash`;
 * - `resumeHandle`: continue a waiting or budget-out run, keeping its inputs;
 * - `pipeline`: a data pipeline (plan, D3), compiled into a Flow and registered on
 *   the way if it is new; a registered one runs by `name`, as a FluxNode does;
 * - `flow`: an existing Flow of `context.home`, run as its FluxNode (`fluxNodeRunFlowSchema`); needs `context.home`
 *   and takes no `context.flowId`.
 *
 * - `inputs`: the inputs, checked against an inline spec here and against a
 *   registered one by Core; not allowed with `resumeHandle`;
 * - `options`: overrides of the spec's options, each replacing the declared one;
 *   `retries` still stays at least 3; not allowed with `resumeHandle`, which keeps its first options;
 * - `overrides`: prompts, judge criteria, tool descriptions, models, deadlines, waits and
 *   pace for this run, each entry replacing the declared one; not allowed with `resumeHandle`;
 * - `context`: where and for whom the run happens (see `fluxNodeRunContextSchema`); not allowed with `pipeline`;
 * - `addBudgetUsd`: dollars added to the budget on resume; only with `resumeHandle`;
 * - `secretInputs`: a resumed run's secret inputs (`format: "secret"`), given again because Core never keeps them
 *   once it restarts; only with `resumeHandle`, and only the inputs of that run Core withheld a secret in, each as it
 *   was but for its secret values. Core checks them as it checks a new run's inputs, and never writes them down;
 * - `correlationId`: ties separate runs together, as plain code calling one FluxNode
 *   after another does (plan, D3);
 * - `idempotencyKey`: the same key with the same request returns the same run.
 */
export const fluxNodeRunRequestSchema = z
  .object({
    spec: fluxNodeSpecSchema.optional(),
    name: fluxNodeNameSchema.optional(),
    specHash: fluxNodeFieldSchemas.sha256Hex.optional(),
    resumeHandle: fluxNodeResumeHandleSchema.optional(),
    pipeline: dataPipelineSchema.optional(),
    flow: fluxNodeRunFlowSchema.optional(),
    inputs: jsonObjectSchema.optional(),
    options: fluxNodeOptionsSchema.optional(),
    overrides: fluxNodeOverridesSchema.optional(),
    context: fluxNodeRunContextSchema.optional(),
    addBudgetUsd: fluxNodeFieldSchemas.usd.optional(),
    secretInputs: jsonObjectSchema.optional(),
    correlationId: fluxNodeFieldSchemas.callerKey.optional(),
    idempotencyKey: fluxNodeFieldSchemas.callerKey.optional()
  })
  .strict()
  .superRefine((request, context) => {
    const issue = (path: string, code: string, message: string): void => {
      context.addIssue({ code: z.ZodIssueCode.custom, path: path === "" ? [] : [path], message, params: { code: `run_request.${code}` } });
    };
    const given = [request.spec, request.name, request.resumeHandle, request.pipeline, request.flow].filter((part) => part !== undefined).length;
    if (given !== 1) issue("", "target", "Give exactly one of spec, name, resumeHandle, pipeline and flow.");
    if (request.flow !== undefined && request.context?.home === undefined) issue("flow", "flow_without_home", "A Flow is run in its project: give context.home with flow.");
    if (request.flow !== undefined && request.context?.flowId !== undefined) issue("context", "flow_named_twice", "flow names the Flow already; leave context.flowId out.");
    if (request.specHash !== undefined && request.name === undefined) issue("specHash", "spec_hash_without_name", "specHash picks a version of a registered name; give name with it.");
    if (request.resumeHandle !== undefined && request.inputs !== undefined) issue("inputs", "inputs_on_resume", "A resumed run keeps its inputs; leave inputs out.");
    if (request.resumeHandle !== undefined && request.overrides !== undefined) issue("overrides", "overrides_on_resume", "A resumed run keeps its first overrides; leave overrides out.");
    if (request.pipeline !== undefined && request.overrides !== undefined) issue("overrides", "overrides_on_pipeline", PIPELINE_OVERRIDES);
    if (request.resumeHandle !== undefined && request.options !== undefined) issue("options", "options_on_resume", "A resumed run keeps its first options; leave options out.");
    if (request.context !== undefined && request.pipeline !== undefined) issue("context", "context_on_pipeline", "A pipeline run has no context; leave context out.");
    if (request.context?.flowId !== undefined && request.context.home === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["context", "flowId"], message: "A Flow is bound in its project: give context.home with context.flowId.", params: { code: "run_request.flow_without_home" } });
    }
    if (request.addBudgetUsd !== undefined && request.resumeHandle === undefined) issue("addBudgetUsd", "add_budget_without_resume", "addBudgetUsd raises the budget of a resumed run; give resumeHandle with it.");
    if (request.secretInputs !== undefined && request.resumeHandle === undefined) issue("secretInputs", "secret_inputs_without_resume", "secretInputs gives a resumed run its secret inputs again; give resumeHandle with it.");
    if (request.spec !== undefined) {
      for (const problem of checkFluxNodeRunInputs(request.spec, request.inputs ?? {})) {
        const steps = problem.path.split("/").slice(1).map((step) => step.replaceAll("~1", "/").replaceAll("~0", "~"));
        context.addIssue({ code: z.ZodIssueCode.custom, path: steps, message: problem.message, params: { code: problem.code } });
      }
    }
  });

export type FluxNodeRunRequest = z.infer<typeof fluxNodeRunRequestSchema>;

/** What a caller writes, before the inline spec's defaults are filled. */
export type FluxNodeRunRequestInput = z.input<typeof fluxNodeRunRequestSchema>;

/** Parses an untrusted value into a run request, or every reason it is not one. */
export function parseFluxNodeRunRequest(value: unknown): FluxNodeParseResult<FluxNodeRunRequest> {
  return parseWithZod(fluxNodeRunRequestSchema, value);
}
