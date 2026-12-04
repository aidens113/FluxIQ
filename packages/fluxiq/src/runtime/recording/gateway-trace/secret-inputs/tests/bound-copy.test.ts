import { describe, expect, it } from "vitest";
import type { ClientGatewayTraceEvent, ClientGatewayTraceMemoryStore } from "../../../../../client-gateway/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../run-secrets/index.ts";
import { episode, gatewayEvent, newEpisodes, storedEvents } from "../../tests/episode-builders.ts";
import { automationStudioGatewayTraceSecretInputsBound } from "../index.ts";

const FIRST = "heron-gravel-mint-52";
const OTHER = "pike-orchard-flint-19";

/** An action command that puts `text` into a field, as the gateway sends it. */
function typing(text: string): ReturnType<typeof gatewayEvent> {
  return { ...gatewayEvent({ encoding: "json", value: { type: "server.execute_action", payload: { commandId: "command-1", actionType: "desk.enter", parameters: { target: "f1", text }, lasting: false } } }, "server.execute_action"), kind: "outbound" };
}

/** A trace recorded by a run whose secret input `passphrase` holds `FIRST`, holding one command that put `text` into a field. */
async function recordedTrace(text = FIRST): Promise<{ store: ClientGatewayTraceMemoryStore; traceId: string; events: readonly ClientGatewayTraceEvent[] }> {
  const harness = newEpisodes();
  await runWithAutomationStudioRunSecrets({ passphrase: FIRST }, async () => {
    await harness.episodes.run(episode(), async () => {
      harness.episodes.current()!.sink.record(typing(text));
    });
  });
  const store = harness.stores.get("project-1")!;
  return { store, traceId: "trace-1", events: await storedEvents(store, "trace-1") };
}

function textOf(event: ClientGatewayTraceEvent | undefined): string {
  return JSON.stringify(event?.payload);
}

describe("automationStudioGatewayTraceSecretInputsBound", () => {
  it("gives each binding the value the reading run has for its input, and drops the redaction of a leaf made whole", async () => {
    const { store, traceId, events } = await recordedTrace();
    expect(textOf(events[0])).toContain("[secret input: passphrase]");
    expect(events[0]!.redactions).toEqual([{ path: "/payload/parameters/text", reason: "secret" }]);

    const bound = await automationStudioGatewayTraceSecretInputsBound({ store, traceId }, { passphrase: OTHER });
    expect(bound.store).not.toBe(store);
    const read = await bound.store.readEventRange(traceId, 1, Number.MAX_SAFE_INTEGER);
    expect(read[0]!.payload).toEqual({ encoding: "json", value: { type: "server.execute_action", payload: { commandId: "command-1", actionType: "desk.enter", parameters: { target: "f1", text: OTHER }, lasting: false } } });
    expect(read[0]!.redactions).toEqual([]);
    expect(await bound.store.readManifest(traceId)).toEqual(await store.readManifest(traceId));
    // The stored trace is only read.
    expect(textOf((await storedEvents(store, traceId))[0])).not.toContain(OTHER);
  });

  it("leaves a binding to an input the reading run does not have as it is, still withheld", async () => {
    const { store, traceId } = await recordedTrace();
    const source = { store, traceId };
    expect(await automationStudioGatewayTraceSecretInputsBound(source, { another: OTHER })).toBe(source);
    expect(await automationStudioGatewayTraceSecretInputsBound(source, undefined)).toBe(source);
  });

  it("keeps the redaction of a leaf that still holds something withheld beside the binding", async () => {
    const { store, traceId, events } = await recordedTrace(`${FIRST} card 4111 1111 1111 1111`);
    expect(textOf(events[0])).toContain("[secret input: passphrase] card [withheld: secret]");
    const bound = await automationStudioGatewayTraceSecretInputsBound({ store, traceId }, { passphrase: OTHER });
    const [read] = await bound.store.readEventRange(traceId, 1, Number.MAX_SAFE_INTEGER);
    expect(JSON.stringify(read!.payload)).toContain(`${OTHER} card [withheld: secret]`);
    expect(read!.redactions).toEqual(events[0]!.redactions);
  });
});
