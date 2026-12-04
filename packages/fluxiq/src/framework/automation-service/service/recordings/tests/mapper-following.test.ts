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
    // The same object the mapper is later handed for that entry.
    expect(calls[0]!.following[0]).toBe(calls[1]!.observation);
    // Each call's list is the rest of the one list: as long as what is left of it, and of the same objects, so a
    // mapper that has read one call's list knows every later call's (t1131, B-1).
    for (const [index, { following }] of calls.entries()) {
      expect(following).toHaveLength(count - index - 1);
      if (following.length === 0) continue;
      const middle = following.length >> 1;
      expect([following[0] === calls[index + 1]!.observation, following[middle] === calls[index + 1 + middle]!.observation, following.at(-1) === calls[count - 1]!.observation]).toEqual([true, true, true]);
    }
  });

  it("t1131 finding 24: are read through a view over one list, which costs the same however long the recording is", () => {
    const readMs = (count: number): number => {
      const calls = recordingMapperCalls(timelineOf(count, 1), "r", "d");
      const started = performance.now();
      let read = 0;
      for (const { observation, following } of calls) {
        for (const next of following) {
          read += next.timestamp > observation.timestamp ? 1 : 0;
          if (read % 3 === 0) break;
        }
        read += following.length > 5 ? following[5]!.timestamp : 0;
      }
      expect(read).toBeGreaterThan(0);
      return (performance.now() - started) / count;
    };
    readMs(2_000);
    const few = readMs(5_000), many = readMs(100_000);
    expect(many, `a call took ${few.toFixed(4)} ms of 5,000 and ${many.toFixed(4)} ms of 100,000`).toBeLessThan(few * 4 + 0.05);
  }, 60_000);

  it("t1131 finding 24: are an array to a mapper in everything it reads, and one it cannot change for the calls after it", () => {
    const calls = recordingMapperCalls(timelineOf(6, 1), "r", "d");
    const { following } = calls[2]!;
    const own = [calls[3]!.observation, calls[4]!.observation, calls[5]!.observation];
    expect(Array.isArray(following)).toBe(true);
    expect([...following]).toEqual(own);
    expect(following).toEqual(own);
    expect(following.filter((entry) => entry.observationId !== "e4").map((entry) => entry.observationId)).toEqual(["e3", "e5"]);
    expect([following.slice(1), following.slice(-1), following.at(-1), following.indexOf(own[1]!), following.find((entry) => entry.observationId === "e4"), following[3], 2 in following, 3 in following]).toEqual([own.slice(1), own.slice(-1), own[2], 1, own[1], undefined, true, false]);
    expect(Object.keys(following)).toEqual(["0", "1", "2"]);
    expect(JSON.parse(JSON.stringify(following))).toEqual(JSON.parse(JSON.stringify(own)));
    expect(following.concat([])).toEqual(own);
    expect(() => (following as unknown[]).reverse()).toThrow(TypeError);
    expect(() => (following as unknown[]).push(own[0])).toThrow(TypeError);
    expect(calls[1]!.following.map((entry) => entry.observationId)).toEqual(["e2", "e3", "e4", "e5"]);
  });
});
