// @fluxiq-test-group real-sql
// A run's secret input never reaches the project's database in clear: not in the
// command that put it into the client, not in the client's answer, not in the
// trace's context, however the run ended. The trace is opened in the run's
// context, and an answer arrives where the socket hands it over, which knows no
// run; a trace opened outside every run learns the run's inputs when the run
// records into it. Every file of the project is searched once the pool is closed.
import { AsyncResource } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClientGatewayTraceEventInput } from "../../../../../../client-gateway/index.ts";
import { AutomationStudioGatewayTraceEpisodes, type AutomationStudioGatewayTraceEpisode } from "../../../../../../runtime/recording/gateway-trace/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { projectFiles } from "./keyed-trace-support.ts";
import { SqliteTraceFixture } from "./sqlite-trace-fixture.ts";

const PASSPHRASE = "heron-gravel-mint-52";
/** Words the command carries beside the passphrase, which the search must find, or it proves nothing. */
const BESIDE = "desk.enter";
/** Runs `work` in the context this module was loaded in: no run, as where a socket hands over a client's answer. */
const outsideEveryRun = AsyncResource.bind((work: () => void) => work());

let fixture: SqliteTraceFixture;
let failures: string[];

beforeEach(async () => {
  fixture = await SqliteTraceFixture.create();
  failures = [];
});

afterEach(async () => {
  await fixture.dispose();
});

function episodesOverFixture(): AutomationStudioGatewayTraceEpisodes {
  let clock = Date.parse("2026-12-04T10:00:00.000Z");
  let traces = 0;
  return new AutomationStudioGatewayTraceEpisodes({
    enabled: true,
    storeFor: () => fixture.store,
    now: () => (clock += 1),
    flush: { everyEvents: 1, intervalMs: 60_000 },
    contractVersions: { "client-gateway": "1" },
    gatewayStreams: ["gateway"],
    newTraceId: () => `trace-${(traces += 1)}`,
    reportFailure: (failure) => failures.push(failure.stage)
  });
}

function runEpisode(episodeId: string): AutomationStudioGatewayTraceEpisode {
  return { projectId: SqliteTraceFixture.projectId, episodeId, activity: "execution", context: { schema: { name: "test.run-context", version: "1" }, value: { goal: `sign the day off with ${PASSPHRASE}` } } };
}

function event(kind: "inbound" | "outbound", messageType: string, value: unknown): ClientGatewayTraceEventInput {
  return {
    stream: "gateway",
    kind,
    messageType,
    source: { id: null, sequence: null, timestamp: null },
    correlation: { commandId: "command-1", recordingId: null, causationEventId: null, owner: null, observationRevision: null, baseRevision: null },
    payloadSchema: null,
    payload: kind === "inbound" ? { encoding: "text", text: JSON.stringify(value) } : { encoding: "json", value },
    artifactIds: [],
    redactions: []
  };
}

const command = event("outbound", "server.execute_action", { type: "server.execute_action", payload: { commandId: "command-1", actionType: "desk.enter", parameters: { target: "f1", text: PASSPHRASE }, lasting: false } });
const answer = event("inbound", "client.action_result", { type: "client.action_result", payload: { commandId: "command-1", status: "succeeded", message: `put ${PASSPHRASE} into the field`, state: { [PASSPHRASE]: true } } });

/** The project's files, once its database is closed, that hold `text`. */
async function filesHolding(text: string): Promise<string[]> {
  await fixture.closeAll();
  return (await projectFiles(fixture.projectDirectory)).filter((file) => file.bytes.includes(Buffer.from(text, "utf8"))).map((file) => file.name);
}

/** No file holds the passphrase, and the same search finds the words beside it. */
async function expectNoFileHoldsIt(): Promise<void> {
  expect(failures).toEqual([]);
  expect(await filesHolding(PASSPHRASE)).toEqual([]);
  expect((await filesHolding(BESIDE)).length).toBeGreaterThan(0);
}

describe("a run's secret input in the persisted gateway trace", () => {
  for (const [ending, work] of [
    ["achieved", async () => undefined],
    ["failed", async () => { throw new Error("the run failed"); }],
    ["stopped", async () => { throw Object.assign(new Error("stopped"), { name: "AbortError" }); }]
  ] as const) {
    it(`is in no file when the run ended ${ending}`, async () => {
      const episodes = episodesOverFixture();
      const traced = runWithAutomationStudioRunSecrets({ passphrase: PASSPHRASE }, async () => await episodes.run(runEpisode(`run-${ending}`), async () => {
        const sink = episodes.current()!.sink;
        // Sent from where the socket hands it over, after the client came back: no run is in that context.
        outsideEveryRun(() => sink.record(command));
        outsideEveryRun(() => sink.record(answer));
        await work();
      }));
      await traced.catch(() => undefined);
      const stored = await fixture.store.readEventRange("trace-1", 1, 99);
      expect(stored.map((each) => each.messageType)).toEqual(["server.execute_action", "client.action_result"]);
      expect(JSON.stringify(stored)).toContain("[secret input: passphrase]");
      expect(JSON.stringify(await fixture.store.readManifest("trace-1"))).toContain("[secret input: passphrase]");
      await expectNoFileHoldsIt();
    });
  }

  it("is in no file when the trace was opened outside the run and the run recorded into it", async () => {
    const episodes = episodesOverFixture();
    await episodes.run({ ...runEpisode("build-1"), context: { schema: { name: "test.build-context", version: "1" }, value: null } }, async () => {
      const sink = episodes.current()!.sink;
      await runWithAutomationStudioRunSecrets({ passphrase: PASSPHRASE }, async () => sink.record(command));
      outsideEveryRun(() => sink.record(answer));
    });
    expect(JSON.stringify(await fixture.store.readEventRange("trace-1", 1, 99))).toContain("[secret input: passphrase]");
    await expectNoFileHoldsIt();
  });
});
