// GET runs/{runId}/evidence: what a run did, for a client that judges it (the Lab) or shows it (the panel), read
// from what Core already keeps for the run's attempt: nothing is captured for it. The run's own events and result
// come first; then, for each attempt the run made, its row (route, status, spend, simulation, loops, where it
// started from), its trail (every call it sent and every step a saved Flow's run made, each with its outcome), the
// steps it wrote, what it tried, its task result, the runtime session it ran under (the run detail, every action
// record, every runtime event) and every dataset that session stored, with all of its rows as the dataset's JSON
// export gives them.
//
// What Core keeps for an attempt is its own record (the run detail, the action records, the tried record): this
// contract carries those as JSON objects, as Core stored them, and types only the frame around them. A part Core
// could not read is named in `gaps` with the reason, never left out silently.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { fluxNodeNameSchema } from "../flow/index.ts";
import { parseWithZod, type FluxNodeParseResult } from "../issue/index.ts";
import { jsonObjectSchema, jsonValueSchema } from "../json/index.ts";
import { FLUXNODE_RUN_PATH_KINDS, fluxNodeCostSchema, fluxNodeRunEventSchema, fluxNodeRunResultSchema } from "../run/index.ts";
import { FLUXNODE_ATTEMPT_ROUTES, FLUXNODE_ATTEMPT_SIMULATION_VERDICTS, FLUXNODE_ATTEMPT_STATUSES, FLUXNODE_ATTEMPT_WAIT_REASONS, FLUXNODE_EVIDENCE_PARTS } from "./evidence-kinds.ts";
import { FLUXNODE_RUN_STATES } from "./run-state.ts";

const digestSchema = z.string().min(1).max(256);

/**
 * One dataset the attempt's session stored: its summary as Core keeps it, its stored schema (every field it declares,
 * so a field no row holds can still be restored), and every row in the reader's view.
 */
export const fluxNodeEvidenceDatasetSchema = z
  .object({
    datasetId: fluxNodeFieldSchemas.id,
    runId: fluxNodeFieldSchemas.id,
    recordCount: fluxNodeFieldSchemas.count,
    summary: jsonObjectSchema,
    schema: jsonObjectSchema,
    rows: z.array(jsonObjectSchema)
  })
  .strict();

export type FluxNodeEvidenceDataset = z.infer<typeof fluxNodeEvidenceDatasetSchema>;

/**
 * A saved Flow's run inside the attempt, recorded as a run of the Flow under its own session (`sessionRunId`), made by the
 * attempt's segment `segmentRunId` (the attempt's run in that segment; a carry-on opens a new one): its run detail and
 * every action record and runtime event, Core's projection of what the engine traced. Each action record names its node
 * and action, its outcome, the rung a retry or a held state took, its readiness, how its target was found and what
 * recovery did; the run detail holds the recovery attempts and interventions.
 */
export const fluxNodeEvidenceFlowRunSchema = z
  .object({
    sessionRunId: fluxNodeFieldSchemas.id,
    segmentRunId: fluxNodeFieldSchemas.id,
    runDetail: jsonObjectSchema,
    actions: z.array(jsonObjectSchema),
    runtimeEvents: z.array(jsonObjectSchema)
  })
  .strict();

export type FluxNodeEvidenceFlowRun = z.infer<typeof fluxNodeEvidenceFlowRunSchema>;

/**
 * One attempt the run made:
 *
 * - `attemptId`, `flowId`, `ordinal`: the attempt, the Flow it worked in, and which attempt at the task it was;
 * - `route`: how it went (`FLUXNODE_ATTEMPT_ROUTES`), and `path`, the same in a run result's terms;
 * - `status`, `waitingFor`: where it stands;
 * - `startedFrom`: the saved steps a later attempt began from, used (`use`) or repaired (`repair`);
 * - `spend`, `budgetUsd`: its model calls, tokens, billed dollars and time, and its purse;
 * - `liveSteps`: steps it took on the real environment; `simulation`: the offline engine's verdict; `loopsCaught`: the repeats caught;
 * - `sessionRunId`: the runtime session it ran under, where its actions, runtime events and datasets are kept;
 * - `candidateId`, `draftKept`: the draft it saved, or why an ending that wrote steps has none;
 * - `replay`: how a replay of the saved Flow was checked;
 * - `trail`: what it did on the environment, in order: every call its rounds sent and every step a saved Flow's run made,
 *   each with what it did, on what, its outcome and the framework's own facts (status, failure, effect), as the attempt
 *   keeps them for its judge; empty where the attempt kept none;
 * - `steps`: the steps it wrote; `tried`: what it tried, across rounds; `taskResult`: its result as the attempt keeps it
 *   (rows reference, lasting acts and what they did);
 * - `runDetail`: the session's run detail (summary, action attempts, interventions and recovery, route decisions);
 *   `actions`: every action record with its outcome; `runtimeEvents`: every runtime event, oldest first;
 * - `flowRuns`: the saved Flow's recorded runs inside the attempt, oldest first, whichever segment made each
 *   (`fluxNodeEvidenceFlowRunSchema`); empty where it ran none;
 * - `datasets`: every dataset the session stored, with its schema and rows.
 */
export const fluxNodeAttemptEvidenceSchema = z
  .object({
    attemptId: fluxNodeFieldSchemas.id,
    flowId: fluxNodeFieldSchemas.id,
    ordinal: z.number().int().min(1),
    route: z.enum(FLUXNODE_ATTEMPT_ROUTES),
    path: z.enum(FLUXNODE_RUN_PATH_KINDS),
    status: z.enum(FLUXNODE_ATTEMPT_STATUSES),
    waitingFor: z.enum(FLUXNODE_ATTEMPT_WAIT_REASONS).optional(),
    startedFrom: z.object({ route: z.enum(["use", "repair"]), attemptId: fluxNodeFieldSchemas.id, stepsDigest: digestSchema }).strict().optional(),
    spend: z.object({ calls: fluxNodeFieldSchemas.count, inputTokens: fluxNodeFieldSchemas.count, outputTokens: fluxNodeFieldSchemas.count, usd: fluxNodeFieldSchemas.usd, ms: fluxNodeFieldSchemas.count }).strict(),
    budgetUsd: fluxNodeFieldSchemas.usd,
    liveSteps: fluxNodeFieldSchemas.count,
    simulation: z.object({ verdict: z.enum(FLUXNODE_ATTEMPT_SIMULATION_VERDICTS), flags: fluxNodeFieldSchemas.count }).strict().optional(),
    loopsCaught: jsonValueSchema,
    startedAt: fluxNodeFieldSchemas.epochMs,
    endedAt: fluxNodeFieldSchemas.epochMs.optional(),
    sessionRunId: fluxNodeFieldSchemas.id.optional(),
    candidateId: fluxNodeFieldSchemas.id.optional(),
    draftKept: z.enum(["not_assembled", "not_saved"]).optional(),
    replay: jsonObjectSchema.optional(),
    trail: z.array(jsonObjectSchema),
    steps: z.array(jsonObjectSchema),
    tried: jsonObjectSchema.optional(),
    taskResult: jsonObjectSchema.optional(),
    runDetail: jsonObjectSchema.optional(),
    actions: z.array(jsonObjectSchema),
    runtimeEvents: z.array(jsonObjectSchema),
    flowRuns: z.array(fluxNodeEvidenceFlowRunSchema),
    datasets: z.array(fluxNodeEvidenceDatasetSchema)
  })
  .strict();

export type FluxNodeAttemptEvidence = z.infer<typeof fluxNodeAttemptEvidenceSchema>;

/** A part of the evidence Core could not read: which, for which attempt when it is one attempt's, and why. */
export const fluxNodeEvidenceGapSchema = z.object({ part: z.enum(FLUXNODE_EVIDENCE_PARTS), attemptId: fluxNodeFieldSchemas.id.optional(), reason: fluxNodeFieldSchemas.personText }).strict();

export type FluxNodeEvidenceGap = z.infer<typeof fluxNodeEvidenceGapSchema>;

/**
 * The response body:
 *
 * - `runId`, `name`, `specHash`, `state`, `startedAt`, `cost`: the run, as `GET runs/{runId}` reports it;
 * - `projectId`, `flowId`: where its attempt lived, once known;
 * - `result`: present exactly when the run has ended;
 * - `events`: every event the run told, oldest first, `ended` last once it ended;
 * - `attempts`: what each attempt did; empty while the run has made none it can name (still running, stopped before
 *   its attempt began, or a pipeline, whose map steps are runs of their own);
 * - `gaps`: the parts Core could not read, each with its reason.
 */
export const fluxNodeRunEvidenceSchema = z
  .object({
    runId: fluxNodeFieldSchemas.id,
    name: fluxNodeNameSchema,
    specHash: fluxNodeFieldSchemas.sha256Hex.optional(),
    state: z.enum(FLUXNODE_RUN_STATES),
    startedAt: fluxNodeFieldSchemas.epochMs,
    cost: fluxNodeCostSchema,
    projectId: fluxNodeFieldSchemas.id.optional(),
    flowId: fluxNodeFieldSchemas.id.optional(),
    result: fluxNodeRunResultSchema.optional(),
    events: z.array(fluxNodeRunEventSchema),
    attempts: z.array(fluxNodeAttemptEvidenceSchema).max(64),
    gaps: z.array(fluxNodeEvidenceGapSchema).max(256)
  })
  .strict()
  .superRefine((evidence, context) => {
    if ((evidence.state === "running") !== (evidence.result === undefined)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["result"], message: "A run's evidence has its result exactly when it has ended.", params: { code: "run_evidence.result" } });
    }
  });

export type FluxNodeRunEvidence = z.infer<typeof fluxNodeRunEvidenceSchema>;

/** Parses an untrusted value into a run's evidence, or every reason it is not one. */
export function parseFluxNodeRunEvidence(value: unknown): FluxNodeParseResult<FluxNodeRunEvidence> {
  return parseWithZod(fluxNodeRunEvidenceSchema, value);
}
