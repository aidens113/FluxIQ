// POST flows/import: takes a Flow another engine or project exported (`fluxNodeFlowExportSchema`, POST
// fluxnodes/{name}/export) into a project here, under a FluxNode name, so the next run of that FluxNode replays it
// rather than exploring. The export says which FluxNode it served (its spec travels in the exported Flow's own
// metadata) and carries the steps a replay runs; the import registers that spec under the name and makes those steps
// the learned Flow a run replays.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { flowPathSchema, fluxNodeNameSchema } from "../flow/index.ts";
import { parseWithZod, type FluxNodeParseResult } from "../issue/index.ts";
import { fluxNodeFlowExportSchema } from "./export-flow.ts";

/**
 * - `flow`: the export, as POST fluxnodes/{name}/export answered it;
 * - `name`: the FluxNode name to file it under; absent, the export's own;
 * - `home`: the project it goes into; absent, the owner project "FluxNodes";
 * - `replace`: a name already registered there with another spec is refused unless this is true, which registers the
 *   imported spec under the name in its place.
 */
export const fluxNodeImportFlowRequestSchema = z
  .object({
    flow: fluxNodeFlowExportSchema,
    name: fluxNodeNameSchema.optional(),
    home: z.object({ projectId: fluxNodeFieldSchemas.id }).strict().optional(),
    replace: z.boolean().default(false)
  })
  .strict();

export type FluxNodeImportFlowRequest = z.infer<typeof fluxNodeImportFlowRequestSchema>;

/** What a caller writes, before `replace` defaults. */
export type FluxNodeImportFlowRequestInput = z.input<typeof fluxNodeImportFlowRequestSchema>;

/**
 * The response body: the FluxNode the Flow is now filed under (`name`, `specHash`), its Flow and project, the digest of
 * the steps its next run replays, whether registering made a new FluxNode (`created`), and the spec it replaced when
 * `replace` took the name from another (`previousSpecHash`).
 */
export const fluxNodeImportFlowResponseSchema = z
  .object({
    name: fluxNodeNameSchema,
    specHash: fluxNodeFieldSchemas.sha256Hex,
    projectId: fluxNodeFieldSchemas.id,
    flowId: fluxNodeFieldSchemas.id,
    flowPath: flowPathSchema,
    stepsDigest: fluxNodeFieldSchemas.sha256Hex,
    created: z.boolean(),
    previousSpecHash: fluxNodeFieldSchemas.sha256Hex.optional()
  })
  .strict();

export type FluxNodeImportFlowResponse = z.infer<typeof fluxNodeImportFlowResponseSchema>;

/** Parses an untrusted value into an import request, or every reason it is not one. */
export function parseFluxNodeImportFlowRequest(value: unknown): FluxNodeParseResult<FluxNodeImportFlowRequest> {
  return parseWithZod(fluxNodeImportFlowRequestSchema, value);
}
