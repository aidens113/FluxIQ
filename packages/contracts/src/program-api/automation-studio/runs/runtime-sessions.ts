// Inputs of the Automation Studio endpoints that read a Flow's runs (runtime
// sessions). Starting, stopping and holding a run are the FluxNode API's (t1114).

import { z } from "zod/v4";
import { programApiInput } from "../../input/index.ts";

const projectId = z.string().trim().min(1).describe("The project the Flow belongs to.");
const flowId = z.string().trim().min(1).describe("The Flow.");
const runId = z.string().trim().min(1).describe("The run.");

/** `list-runtime-sessions`: a page of the project's runs, newest first. */
export const listRuntimeSessionsInput = programApiInput(z.object({
  projectId,
  flowId: flowId.optional().describe("Only this Flow's runs; leave out for every Flow in the project."),
  statuses: z.array(z.enum(["queued", "running", "waiting", "succeeded", "failed", "cancelled", "interrupted"])).optional().describe("Only runs in one of these states."),
  runIds: z.array(z.string().trim().min(1)).optional().describe("Only these runs."),
  limit: z.number().int().min(1).max(200).optional().describe("The most runs to return in one page."),
  cursor: z.string().optional().describe("The cursor a previous page gave for the next page.")
}));

/** `get-runtime-session`: one run, with its steps and what it found. */
export const getRuntimeSessionInput = programApiInput(z.object({ projectId, runId }));

export type ListRuntimeSessionsInput = ReturnType<typeof listRuntimeSessionsInput.parse>;
export type GetRuntimeSessionInput = ReturnType<typeof getRuntimeSessionInput.parse>;
