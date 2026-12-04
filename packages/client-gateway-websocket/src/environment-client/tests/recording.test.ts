// WE-1: a client made with `createEnvironmentClient` starts and stops a recording on its own session, hears Core start
// and stop one, and records a person's act only into the recording going.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import type { EnvironmentClientOptions, EnvironmentRecording } from "../index.ts";
import { ready, sentOf, settle, TOKEN } from "./lane.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

type Emit = Parameters<NonNullable<EnvironmentClientOptions["record"]>>[0];
const PRESSED = { eventType: "pressed", payload: { node: { ref: "r-start", attributes: { role: "button", text: "Start" } } } };

/** What the promise has settled to so far: still waiting, its value, or its error's message. */
function watch<T>(promise: Promise<T>): { state: "waiting" | "done" | "failed"; value?: T; error?: string } {
  const seen: { state: "waiting" | "done" | "failed"; value?: T; error?: string } = { state: "waiting" };
  promise.then((value) => Object.assign(seen, { state: "done", value }), (error: unknown) => Object.assign(seen, { state: "failed", error: error instanceof Error ? error.message : String(error) }));
  return seen;
}

describe("createEnvironmentClient recording", () => {
  it("refuses a person's act, sending nothing, while no recording is going", async () => {
    let emit: Emit | undefined;
    const lane = await ready({ record: (send) => { emit = send; } });
    await expect(emit!(PRESSED)).rejects.toThrow("environment_client.not_recording");
    expect(sentOf(lane.socket(), "client.recording_event")).toHaveLength(0);
  });

  it("starts a recording on its own session, answers once Core started it, and records into it", async () => {
    let emit: Emit | undefined;
    const heard: Array<EnvironmentRecording | undefined> = [];
    const lane = await ready({ record: (send) => { emit = send; }, onRecording: (recording) => heard.push(recording) });
    const started = watch(lane.client.startRecording("  How a ticket is bought.  "));
    await settle();
    const [asked] = sentOf(lane.socket(), "client.start_recording");
    expect(asked!.payload).toMatchObject({ description: "How a ticket is bought.", domainId: "kiosk" });
    const recordingId = asked!.payload.recordingId as string;
    expect(recordingId).toMatch(/^[A-Za-z0-9._:-]{1,128}$/u);
    // Not going until Core says so: an act now is refused.
    expect(started.state).toBe("waiting");
    await expect(emit!(PRESSED)).rejects.toThrow("environment_client.not_recording");
    lane.socket().serverSays("server.start_recording", { recordingId, projectId: "project.fluxnodes", domainId: "kiosk" });
    await settle();
    expect(started).toMatchObject({ state: "done", value: { recordingId, description: "How a ticket is bought." } });
    expect(lane.client.recording()).toEqual({ recordingId, description: "How a ticket is bought." });
    expect(heard).toEqual([{ recordingId, description: "How a ticket is bought." }]);
    await emit!(PRESSED);
    expect(sentOf(lane.socket(), "client.recording_event")[0]!.payload).toMatchObject({ recordingId, eventType: "pressed" });
  });

  it("stops the recording, answering only once Core says it is finished, and refuses acts from the moment it was asked", async () => {
    let emit: Emit | undefined;
    const heard: Array<EnvironmentRecording | undefined> = [];
    const lane = await ready({ record: (send) => { emit = send; }, onRecording: (recording) => heard.push(recording) });
    const starting = lane.client.startRecording("How a ticket is bought.");
    await settle();
    const recordingId = sentOf(lane.socket(), "client.start_recording")[0]!.payload.recordingId as string;
    lane.socket().serverSays("server.start_recording", { recordingId });
    await starting;
    const stopped = watch(lane.client.stopRecording());
    await settle();
    expect(sentOf(lane.socket(), "client.stop_recording")[0]!.payload).toEqual({ recordingId });
    expect(stopped.state).toBe("waiting");
    expect(lane.client.recording()).toBeUndefined();
    await expect(emit!(PRESSED)).rejects.toThrow("environment_client.not_recording");
    // A stop naming another recording is not about this one.
    lane.socket().serverSays("server.stop_recording", { recordingId: "recording.other" });
    await settle();
    expect(stopped.state).toBe("waiting");
    lane.socket().serverSays("server.stop_recording", { recordingId });
    await settle();
    expect(stopped).toMatchObject({ state: "done", value: { recordingId, description: "How a ticket is bought." } });
    expect(heard).toEqual([{ recordingId, description: "How a ticket is bought." }, undefined]);
  });

  it("hears Core start and stop a recording it did not ask for, and records into it while it goes", async () => {
    let emit: Emit | undefined;
    const heard: Array<EnvironmentRecording | undefined> = [];
    const lane = await ready({ record: (send) => { emit = send; }, onRecording: (recording) => heard.push(recording) });
    lane.socket().serverSays("server.start_recording", { recordingId: "recording.panel.7" });
    await settle();
    expect(lane.client.recording()).toEqual({ recordingId: "recording.panel.7" });
    await emit!(PRESSED);
    lane.socket().serverSays("server.stop_recording", { recordingId: "recording.panel.7" });
    await settle();
    expect(lane.client.recording()).toBeUndefined();
    await expect(emit!(PRESSED)).rejects.toThrow("environment_client.not_recording");
    expect(heard).toEqual([{ recordingId: "recording.panel.7" }, undefined]);
    expect(sentOf(lane.socket(), "client.recording_event").map((event) => event.payload.recordingId)).toEqual(["recording.panel.7"]);
  });

  it("rejects a start Core refuses in Core's words, and a description it would refuse before sending", async () => {
    const lane = await ready();
    await expect(lane.client.startRecording("   ")).rejects.toThrow("environment_client.recording_description_required");
    expect(sentOf(lane.socket(), "client.start_recording")).toHaveLength(0);
    const started = watch(lane.client.startRecording("How a ticket is bought."));
    await settle();
    const recordingId = sentOf(lane.socket(), "client.start_recording")[0]!.payload.recordingId as string;
    // An error about something else, or naming another recording, is not this start's answer.
    lane.socket().serverSays("server.error", { code: "recording.event_rejected", message: "Recording event kiosk.wiggled was rejected." });
    lane.socket().serverSays("server.error", { code: "recording.project_required", message: "No project.", metadata: { recordingId: "recording.other" } });
    await settle();
    expect(started.state).toBe("waiting");
    lane.socket().serverSays("server.error", { code: "recording.project_required", message: "Recording cannot start because there is no open project.", metadata: { recordingId } });
    await settle();
    expect(started.state).toBe("failed");
    expect(started.error).toContain("environment_client.recording_refused");
    expect(started.error).toContain("recording.project_required");
    expect(started.error).toContain("no open project");
    expect(lane.client.recording()).toBeUndefined();
  });

  it("refuses a stop with none going, and a second start while one goes", async () => {
    const lane = await ready();
    await expect(lane.client.stopRecording()).rejects.toThrow("environment_client.not_recording");
    lane.socket().serverSays("server.start_recording", { recordingId: "recording.panel.8" });
    await settle();
    await expect(lane.client.startRecording("Another one.")).rejects.toThrow("environment_client.recording_busy");
  });

  it("asks a start again on the next session when Core's answer was lost with the connection", async () => {
    const lane = await ready();
    const started = watch(lane.client.startRecording("How a ticket is bought."));
    await settle();
    const recordingId = sentOf(lane.socket(), "client.start_recording")[0]!.payload.recordingId as string;
    const first = lane.socket();
    first.drop();
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    const next = FakeSocket.latest();
    expect(next).not.toBe(first);
    next.serverSays("server.session_ready", { sessionId: "wire.2", token: TOKEN });
    await settle();
    expect(sentOf(next, "client.start_recording").map((message) => message.payload.recordingId)).toContain(recordingId);
    next.serverSays("server.start_recording", { recordingId });
    await settle();
    expect(started).toMatchObject({ state: "done", value: { recordingId } });
  });

  it("rejects what still waits when the client stops, keeping a recording it was stopping as going", async () => {
    const lane = await ready();
    lane.socket().serverSays("server.start_recording", { recordingId: "recording.panel.9" });
    await settle();
    const stopped = watch(lane.client.stopRecording());
    await settle();
    await lane.client.stop();
    await settle();
    expect(stopped.state).toBe("failed");
    expect(stopped.error).toContain("environment_client.stopped");
    expect(lane.client.recording()).toEqual({ recordingId: "recording.panel.9" });
  });
});
