// What a FluxNode run returns (plan, N3-N7). A run ends one of five ways: its outputs pass,
// its budget is gone, the program stopped it, a person must act and the run is waiting with
// a resume handle (plan, N5-N6), or it failed, and then says its code and its cause.

import { z } from "zod";
import { DATA_PIPELINE_MAX_STEPS, datasetRefSchema, dataLineageSchema } from "../data/index.ts";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { flowPathSchema, fluxNodeNameSchema } from "../flow/index.ts";
import { parseWithZod, type FluxNodeParseResult } from "../issue/index.ts";
import { jsonValueSchema } from "../json/index.ts";
import { jsonTypeSchemaSchema } from "../type-schema/index.ts";
import { fluxNodeCostSchema } from "./cost.ts";
import { FLUXNODE_RUN_ENDING_CODES } from "./ending-codes.ts";
import { FLUXNODE_RUN_PATH_KINDS } from "./path-kinds.ts";
import { fluxNodeRunOfflineSchema } from "./offline/index.ts";
import { fluxNodeRunPinnedSchema } from "./pinned.ts";
import { fluxNodePredictionSummarySchema } from "./prediction/index.ts";
import { fluxNodeRunSettingsSchema } from "./settings.ts";
import { fluxNodeVerdictSchema } from "./verdict.ts";

/**
 * - `achieved`: the outputs passed (the type, then the check, then the judge as configured);
 * - `budget_out`: the budget is gone; the best partial result and a resume handle come back;
 * - `stopped`: the program stopped it (an `AbortSignal`) or a person pressed Stop;
 * - `waiting_for_person`: only a person can go on; `waitingFor` says why and the
 *   resume handle continues it;
 * - `failed`: the run could not do what it set out to, for the reason `endingCode` names
 *   and `endingCause` says; there is nothing to resume. A stop by a person stays `stopped`,
 *   and a spent budget stays `budget_out`.
 */
export const FLUXNODE_RUN_STATUSES = Object.freeze(["achieved", "budget_out", "stopped", "waiting_for_person", "failed"] as const);

export type FluxNodeRunStatus = (typeof FLUXNODE_RUN_STATUSES)[number];


/** An opaque handle that continues a waiting or budget-out run: 16 to 512 of `A-Z a-z 0-9 . _ ~ -`. */
export const fluxNodeResumeHandleSchema = z.string().regex(/^[A-Za-z0-9._~-]{16,512}$/u, "An opaque resume handle, as Core gave it.");

/** An input to give again as a run is carried on: its name, and whether it is written as text or as JSON. */
export const fluxNodeSecretInputNeededSchema = z.object({ name: z.string(), takes: z.enum(["text", "json"]) }).strict();

export type FluxNodeSecretInputNeeded = z.infer<typeof fluxNodeSecretInputNeededSchema>;

/** When the run started and ended, in epoch milliseconds, and how long it ran. */
export const fluxNodeRunTimingsSchema = z
  .object({ startedAt: fluxNodeFieldSchemas.epochMs, endedAt: fluxNodeFieldSchemas.epochMs, durationMs: fluxNodeFieldSchemas.count })
  .strict()
  .refine((timings) => timings.endedAt >= timings.startedAt, { message: "endedAt is not before startedAt.", path: ["endedAt"], params: { code: "run_result.time_order" } });

/**
 * - `runId`, `name`, `specHash`: the run and the FluxNode it ran (a pipeline has no spec hash);
 * - `flowId`, `flowPath`: the Flow it used or began; a first exploration creates its draft at the start;
 * - `outputs`: what it produced, typed by the spec's `outputs` when declared, and
 *   otherwise described by `outputsType`, the type Core inferred;
 * - `verdict`, `path`, `cost`, `timings`: see their schemas;
 * - `resumeHandle`: present for `budget_out` and `waiting_for_person`, optional for `stopped` (a Stop can be carried on), never otherwise;
 * - `waitingFor`: what a person must do, only for `waiting_for_person`;
 * - `waitingReason`: `person`, `setup` (a missing model key or similar) or `client` (no client for its runtime is connected), only for `waiting_for_person`;
 * - `secretInputsNeeded`: the inputs a person must give again (`secretInputs`) to carry the run on, because Core never keeps
 *   a secret and has restarted since the run started, and how each is written: `text` is text as it is, `json` a JSON value.
 *   A name is whatever the run's input was called, so it has no bound of its own. Only where there is a `resumeHandle`;
 * - `endingCode`, `endingCause`: why the run failed, in a code and in plain words; present exactly when the run is `failed`;
 * - `projectId`, `attemptId`: the project and attempt the run happened in;
 * - `lineage`: where output values came from, at most 1000 entries; `datasets`: the
 *   datasets the run stored, one per step of a pipeline at most;
 * - `correlationId`: the caller's, echoed;
 * - `overridesDigest`: the digest of the run's resolved overrides, present only when it had any;
 * - `offline`: what the offline engine did and the settings behind it, when the run reports it;
 * - `prediction`: next-action prediction counts and estimated savings, when the run reports it;
 * - `pinned`: present when the FluxNode is pinned: the version the run replayed, and any change it held;
 * - `settings`: every effective setting of the run, with the layer that set it, when the run reports it.
 *
 * An `achieved` run's verdict is never `refuted`.
 */
export const fluxNodeRunResultSchema = z
  .object({
    runId: fluxNodeFieldSchemas.id,
    name: fluxNodeNameSchema,
    specHash: fluxNodeFieldSchemas.sha256Hex.optional(),
    flowId: fluxNodeFieldSchemas.id,
    flowPath: flowPathSchema,
    status: z.enum(FLUXNODE_RUN_STATUSES),
    outputs: jsonValueSchema.optional(),
    outputsType: jsonTypeSchemaSchema.optional(),
    verdict: fluxNodeVerdictSchema,
    path: z.enum(FLUXNODE_RUN_PATH_KINDS),
    cost: fluxNodeCostSchema,
    timings: fluxNodeRunTimingsSchema,
    resumeHandle: fluxNodeResumeHandleSchema.optional(),
    waitingFor: fluxNodeFieldSchemas.personText.optional(),
    waitingReason: z.enum(["person", "setup", "client"]).optional(),
    secretInputsNeeded: z.array(fluxNodeSecretInputNeededSchema).min(1).optional(),
    endingCode: z.enum(FLUXNODE_RUN_ENDING_CODES).optional(),
    endingCause: fluxNodeFieldSchemas.personText.optional(),
    projectId: fluxNodeFieldSchemas.id.optional(),
    attemptId: fluxNodeFieldSchemas.id.optional(),
    lineage: z.array(dataLineageSchema).max(1000).optional(),
    datasets: z.array(datasetRefSchema).max(DATA_PIPELINE_MAX_STEPS).optional(),
    correlationId: fluxNodeFieldSchemas.callerKey.optional(),
    overridesDigest: fluxNodeFieldSchemas.sha256Hex.optional(),
    pinned: fluxNodeRunPinnedSchema.optional(),
    offline: fluxNodeRunOfflineSchema.optional(),
    prediction: fluxNodePredictionSummarySchema.optional(),
    settings: fluxNodeRunSettingsSchema.optional()
  })
  .strict()
  .superRefine((result, context) => {
    const issue = (path: string, code: string, message: string): void => {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message, params: { code: `run_result.${code}` } });
    };
    if (result.status === "achieved" && result.verdict.label === "refuted") issue("verdict", "achieved_refuted", "An achieved run's outputs passed, so its verdict is not refuted.");
    const resumable = result.status === "budget_out" || result.status === "waiting_for_person";
    if (resumable && result.resumeHandle === undefined) issue("resumeHandle", "resume_missing", `A ${result.status} run returns a resume handle.`);
    if (!resumable && result.status !== "stopped" && result.resumeHandle !== undefined) issue("resumeHandle", "resume_unexpected", `A ${result.status} run has nothing to resume.`);
    if ((result.status === "waiting_for_person") !== (result.waitingFor !== undefined)) issue("waitingFor", "waiting_for", "waitingFor is present exactly when the run waits for a person.");
    if (result.waitingReason !== undefined && result.status !== "waiting_for_person") issue("waitingReason", "waiting_reason", "waitingReason is only for a run that waits for a person.");
    if (result.secretInputsNeeded !== undefined && result.resumeHandle === undefined) issue("secretInputsNeeded", "secret_inputs_needed", "secretInputsNeeded is only for a run that can be carried on, so it comes with a resumeHandle.");
    const failed = result.status === "failed";
    if (failed !== (result.endingCode !== undefined)) issue("endingCode", "ending", "endingCode is present exactly when the run failed.");
    if (failed !== (result.endingCause !== undefined)) issue("endingCause", "ending", "endingCause is present exactly when the run failed.");
  });

export type FluxNodeRunResult = z.infer<typeof fluxNodeRunResultSchema>;

/** Parses an untrusted value into a run result, or every reason it is not one. */
export function parseFluxNodeRunResult(value: unknown): FluxNodeParseResult<FluxNodeRunResult> {
  return parseWithZod(fluxNodeRunResultSchema, value);
}
