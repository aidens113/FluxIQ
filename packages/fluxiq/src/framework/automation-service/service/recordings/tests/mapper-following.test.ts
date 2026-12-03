// What a recording mapper is shown after an observation is every later entry, however many and however large: it is the
// domain's own code reading the recording, not a model's view of it (t1131).
import { describe, expect, it } from "vitest";
import type { RecordingSession } from "../../../../../flows/authoring/model/index.ts";
import { recordingMapperCalls } from "../proposal-candidates.ts";

const timelineOf = (count: number, padding: number): RecordingSession["timeline"] =>
  Array.from({ length: count }, (_, index) => ({ id: `e${index}`, recordingId: "r", timestamp: index, monotonicOffsetMs: index, sequence: index, sourceId: "s", type: "click", note: "x".repeat(padding) })) as unknown as RecordingSession["timeline"];

describe("the entries a recording mapper is shown after an observation", () => {
  it.each([["past the 32 it was once shown", 100, 20], ["past what any model view holds", 400, 6_000]])("are every one, %s", (_what, count, padding) => {
    const calls = recordingMapperCalls(timelineOf(count, padding), "r", "d");
    expect(calls[0]!.following.map((entry) => entry.observationId)).toEqual(Array.from({ length: count - 1 }, (_, index) => `e${index + 1}`));
    expect(calls[count - 4]!.following).toHaveLength(3);
    expect(calls[count - 1]!.following).toEqual([]);
    // The same object the mapper is later handed for that entry, in a list of the call's own.
    expect(calls[0]!.following[0]).toBe(calls[1]!.observation);
    expect(calls[0]!.following).not.toBe(calls[0]!.following);
  });
});
