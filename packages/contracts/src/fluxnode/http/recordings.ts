// Remote recording lifecycle over the FluxNode HTTP API: starting and stopping a
// connected client's recording, updating a recording's description, name or archive
// state, listing recordings in authorized projects, and deleting recordings.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../fields/index.ts";

const homeSchema = z.object({ projectId: fluxNodeFieldSchemas.id }).strict();
const trimmedShortText = z.string().trim().min(1).max(200).pipe(fluxNodeFieldSchemas.shortText);
const trimmedDescription = z.string().trim().min(1).max(4000).pipe(fluxNodeFieldSchemas.personText);

export type FluxNodeRecordingStatus = "recording" | "completed";

/** A summary view of one recording in a project, returned by recording lifecycle endpoints. */
export const fluxNodeRecordingSchema = z
  .object({
    recordingId: fluxNodeFieldSchemas.id,
    projectId: fluxNodeFieldSchemas.id.optional(),
    name: fluxNodeFieldSchemas.shortText.optional(),
    description: fluxNodeFieldSchemas.personText.optional(),
    archived: z.boolean().optional(),
    status: z.enum(["recording", "completed"]),
    domainId: fluxNodeFieldSchemas.id.nullable().optional(),
    clientId: fluxNodeFieldSchemas.id.optional(),
    sessionId: fluxNodeFieldSchemas.id.optional(),
    startedAt: fluxNodeFieldSchemas.epochMs,
    endedAt: fluxNodeFieldSchemas.epochMs.optional(),
    updatedAt: fluxNodeFieldSchemas.epochMs,
    eventCount: fluxNodeFieldSchemas.count,
    noteCount: fluxNodeFieldSchemas.count
  })
  .strict();

export type FluxNodeRecording = z.infer<typeof fluxNodeRecordingSchema>;

/** POST recordings/start: start a recording on an authorized connected client. */
export const fluxNodeStartRecordingRequestSchema = z
  .object({
    description: trimmedDescription,
    home: homeSchema.optional(),
    clientId: fluxNodeFieldSchemas.id.optional(),
    sessionId: fluxNodeFieldSchemas.id.optional(),
    domainId: fluxNodeFieldSchemas.id.optional()
  })
  .strict();

export type FluxNodeStartRecordingRequest = z.infer<typeof fluxNodeStartRecordingRequestSchema>;

/** The response body of POST recordings/start: the started recording. */
export const fluxNodeStartRecordingResponseSchema = fluxNodeRecordingSchema;

/** POST recordings/stop: stop an active recording on an authorized connected client. */
export const fluxNodeStopRecordingRequestSchema = z
  .object({
    sessionId: fluxNodeFieldSchemas.id.optional(),
    clientId: fluxNodeFieldSchemas.id.optional(),
    recordingId: fluxNodeFieldSchemas.id.optional(),
    home: homeSchema.optional()
  })
  .strict();

export type FluxNodeStopRecordingRequest = z.infer<typeof fluxNodeStopRecordingRequestSchema>;

/** The response body of POST recordings/stop: the finalized recording. */
export const fluxNodeStopRecordingResponseSchema = fluxNodeRecordingSchema;

/** POST recordings/{recordingId}/describe: rename, annotate or archive a recording. */
export const fluxNodeDescribeRecordingRequestSchema = z
  .object({
    description: trimmedDescription.optional(),
    name: trimmedShortText.optional(),
    archived: z.boolean().optional(),
    home: homeSchema.optional()
  })
  .strict();

export type FluxNodeDescribeRecordingRequest = z.infer<typeof fluxNodeDescribeRecordingRequestSchema>;

/** The response body of POST recordings/{recordingId}/describe: the updated recording. */
export const fluxNodeDescribeRecordingResponseSchema = fluxNodeRecordingSchema;

/** GET recordings: query parameters, read from the URL query text. */
export const fluxNodeListRecordingsQuerySchema = z
  .object({
    home: fluxNodeFieldSchemas.id.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0)
  })
  .strict();

export type FluxNodeListRecordingsQuery = z.infer<typeof fluxNodeListRecordingsQuerySchema>;
export type FluxNodeListRecordingsQueryInput = z.input<typeof fluxNodeListRecordingsQuerySchema>;

/** The response body of GET recordings: newest recordings first within authorized projects. */
export const fluxNodeListRecordingsResponseSchema = z
  .object({
    recordings: z.array(fluxNodeRecordingSchema).max(200),
    total: fluxNodeFieldSchemas.count,
    limit: z.number().int().min(1).max(200),
    offset: fluxNodeFieldSchemas.count
  })
  .strict();

export type FluxNodeListRecordingsResponse = z.infer<typeof fluxNodeListRecordingsResponseSchema>;

/** POST recordings/delete: delete one or more recordings in authorized projects. */
export const fluxNodeDeleteRecordingsRequestSchema = z
  .object({
    recordingIds: z.array(fluxNodeFieldSchemas.id).min(1).max(200),
    home: homeSchema.optional()
  })
  .strict();

export type FluxNodeDeleteRecordingsRequest = z.infer<typeof fluxNodeDeleteRecordingsRequestSchema>;

/** The response body of POST recordings/delete: ids of deleted recordings and their proposals. */
export const fluxNodeDeleteRecordingsResponseSchema = z
  .object({
    deletedRecordingIds: z.array(fluxNodeFieldSchemas.id),
    deletedProposalIds: z.array(fluxNodeFieldSchemas.id)
  })
  .strict();

export type FluxNodeDeleteRecordingsResponse = z.infer<typeof fluxNodeDeleteRecordingsResponseSchema>;
