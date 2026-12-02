// POST flows/export: export an existing Flow of a home project by its id, whether or not it is any FluxNode's yet (t1114
// B13): what a client cloning a Flow into another project needs (the Lab's clone mode). The answer is the same document
// POST fluxnodes/{name}/export answers (`fluxNodeFlowExportSchema`), so POST flows/import takes it unchanged. Its FluxNode
// is the one a run of `flow` would run (the Flow's own, else the one its goal and its task's start name), resolved
// without registering anything: an export changes nothing.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { parseWithZod, type FluxNodeParseResult } from "../issue/index.ts";
import { fluxNodeRunFlowSchema } from "../run/index.ts";

/** The request body: the Flow (`flowId`, and `start` for a Flow whose task keeps none, as a `flow` run takes them) and the project it is in. */
export const fluxNodeExportFlowByIdRequestSchema = fluxNodeRunFlowSchema.extend({ home: z.object({ projectId: fluxNodeFieldSchemas.id }).strict() }).strict();

export type FluxNodeExportFlowByIdRequest = z.infer<typeof fluxNodeExportFlowByIdRequestSchema>;

/** Parses an untrusted value into an export-by-id request, or every reason it is not one. */
export function parseFluxNodeExportFlowByIdRequest(value: unknown): FluxNodeParseResult<FluxNodeExportFlowByIdRequest> {
  return parseWithZod(fluxNodeExportFlowByIdRequestSchema, value);
}
