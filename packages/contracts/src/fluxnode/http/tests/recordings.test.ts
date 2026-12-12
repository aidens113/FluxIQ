import { describe, expect, it } from "vitest";
import {
  fluxNodeDeleteRecordingsRequestSchema,
  fluxNodeDeleteRecordingsResponseSchema,
  fluxNodeDescribeRecordingRequestSchema,
  fluxNodeListRecordingsQuerySchema,
  fluxNodeListRecordingsResponseSchema,
  fluxNodeRecordingSchema,
  fluxNodeStartRecordingRequestSchema,
  fluxNodeStopRecordingRequestSchema
} from "../index.ts";

describe("recording HTTP schemas", () => {
  it("validates start, stop, describe, list and delete request bodies strictly", () => {
    expect(fluxNodeStartRecordingRequestSchema.parse({
      description: "  Record inventory lookup  ",
      home: { projectId: "proj_1" },
      clientId: "client_1",
      sessionId: "sess_1",
      domainId: "domain_1"
    })).toEqual({
      description: "Record inventory lookup",
      home: { projectId: "proj_1" },
      clientId: "client_1",
      sessionId: "sess_1",
      domainId: "domain_1"
    });
    expect(fluxNodeStartRecordingRequestSchema.safeParse({ description: "   " }).success).toBe(false);
    expect(fluxNodeStartRecordingRequestSchema.safeParse({ description: "ok", extra: true }).success).toBe(false);
    expect(fluxNodeStartRecordingRequestSchema.safeParse({ description: "ok", home: { projectId: "bad id" } }).success).toBe(false);

    expect(fluxNodeStopRecordingRequestSchema.parse({})).toEqual({});
    expect(fluxNodeStopRecordingRequestSchema.parse({ recordingId: "rec_1", home: { projectId: "proj_1" } })).toEqual({
      recordingId: "rec_1",
      home: { projectId: "proj_1" }
    });
    expect(fluxNodeStopRecordingRequestSchema.safeParse({ extra: 1 }).success).toBe(false);

    expect(fluxNodeDescribeRecordingRequestSchema.parse({
      name: "  Updated title  ",
      description: "  Updated description  ",
      archived: true,
      home: { projectId: "proj_1" }
    })).toEqual({
      name: "Updated title",
      description: "Updated description",
      archived: true,
      home: { projectId: "proj_1" }
    });
    expect(fluxNodeDescribeRecordingRequestSchema.safeParse({ description: "" }).success).toBe(false);
    expect(fluxNodeDescribeRecordingRequestSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(fluxNodeDescribeRecordingRequestSchema.safeParse({ extra: 1 }).success).toBe(false);

    expect(fluxNodeListRecordingsQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(fluxNodeListRecordingsQuerySchema.parse({ home: "proj_1", limit: "25", offset: "10" })).toEqual({
      home: "proj_1",
      limit: 25,
      offset: 10
    });
    expect(fluxNodeListRecordingsQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(fluxNodeListRecordingsQuerySchema.safeParse({ limit: "201" }).success).toBe(false);
    expect(fluxNodeListRecordingsQuerySchema.safeParse({ offset: "-1" }).success).toBe(false);

    expect(fluxNodeDeleteRecordingsRequestSchema.parse({ recordingIds: ["rec_1"], home: { projectId: "proj_1" } })).toEqual({
      recordingIds: ["rec_1"],
      home: { projectId: "proj_1" }
    });
    expect(fluxNodeDeleteRecordingsRequestSchema.safeParse({ recordingIds: [] }).success).toBe(false);
    expect(fluxNodeDeleteRecordingsRequestSchema.safeParse({ recordingIds: ["bad id"] }).success).toBe(false);
  });

  it("validates recording, list and delete response shapes strictly", () => {
    const recording = {
      recordingId: "rec_1",
      projectId: "proj_1",
      name: "Inventory lookup",
      description: "Shows the inventory lookup.",
      archived: false,
      status: "completed" as const,
      domainId: "domain_1",
      clientId: "client_1",
      sessionId: "sess_1",
      startedAt: 100,
      endedAt: 200,
      updatedAt: 200,
      eventCount: 4,
      noteCount: 1
    };
    expect(fluxNodeRecordingSchema.safeParse(recording).success).toBe(true);
    expect(fluxNodeRecordingSchema.safeParse({ ...recording, extra: true }).success).toBe(false);
    expect(fluxNodeListRecordingsResponseSchema.safeParse({ recordings: [recording], total: 1, limit: 50, offset: 0 }).success).toBe(true);
    expect(fluxNodeDeleteRecordingsResponseSchema.safeParse({ deletedRecordingIds: ["rec_1"], deletedProposalIds: ["proposal_1"] }).success).toBe(true);
  });
});
