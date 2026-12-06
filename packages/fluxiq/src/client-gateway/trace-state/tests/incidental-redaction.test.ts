import { describe, expect, it } from "vitest";
import type { ClientGatewayChannelScopeSource } from "../../service/channel-scope/index.ts";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayActionCommand,
  type ClientGatewayActionResult,
  type ClientGatewayCapability,
  type ClientGatewayTraceEvent,
  type ClientGatewayTraceEventInput,
  type ClientGatewayTraceSink
} from "../../index.ts";
import { openTrace, traceScope } from "../../tests/trace-tap-support.ts";
import { message, stateUpdate } from "../../trace-matcher/tests/episode-recording.ts";
import type { ClientGatewayTraceMatcherGateway } from "../../trace-matcher/index.ts";
import { ClientGatewayTraceStateEngine } from "../engine.ts";
import { clientGatewayTraceStateReadableInboundEvent } from "../incidental-redaction.ts";
import { clientGatewayTraceStateRecordedCalls } from "../recorded-calls.ts";
import { clientGatewayTraceStateSightAt } from "../sights.ts";
import type { ClientGatewayTraceStateDomain } from "../types.ts";
import { fakeDomain } from "./fake-domain.ts";

const ACTIONS: ClientGatewayCapability = { id: "example.actions", kind: "action" };
const PICK: ClientGatewayActionCommand = { lasting: true, actionType: "pick", parameters: { part: "stainless steel electric kettle" } };

function makeEvent(
  sequence: number,
  kind: ClientGatewayTraceEvent["kind"],
  messageType: string | null,
  payload: ClientGatewayTraceEvent["payload"],
  redactions: ClientGatewayTraceEvent["redactions"] = [],
  correlation: Partial<ClientGatewayTraceEvent["correlation"]> = {}
): ClientGatewayTraceEvent {
  return {
    traceId: "trace",
    eventId: `event-${sequence}`,
    stream: "gateway",
    sequence,
    source: { id: null, sequence: null },
    time: { logicalMs: sequence * 10, observedAt: "2026-01-01T00:00:00.000Z", sourceTimestamp: null },
    kind,
    messageType,
    correlation: {
      commandId: null,
      recordingId: null,
      causationEventId: null,
      owner: null,
      observationRevision: null,
      baseRevision: null,
      ...correlation
    },
    payloadSchema: null,
    payload,
    artifactIds: [],
    referencedDigests: [],
    provenance: { episodeId: "episode", origin: "live" },
    redactions
  };
}

function wrapWithRedactions(
  inner: ClientGatewayTraceSink,
  redactor: (input: ClientGatewayTraceEventInput) => { payload: ClientGatewayTraceEventInput["payload"]; redactions: ClientGatewayTraceEvent["redactions"] } | undefined
): ClientGatewayTraceSink {
  return {
    record: (input) => {
      const override = redactor(input);
      return inner.record(override ? { ...input, ...override } : input);
    },
    recordArtifact: (artifact) => inner.recordArtifact(artifact),
    markCheckpoint: (checkpoint) => inner.markCheckpoint(checkpoint),
    status: () => inner.status(),
    flush: () => inner.flush(),
    close: (closeInput) => inner.close(closeInput)
  };
}

async function recordTraceWithRedaction(
  traceId: string,
  redactor: (input: ClientGatewayTraceEventInput) => { payload: ClientGatewayTraceEventInput["payload"]; redactions: ClientGatewayTraceEvent["redactions"] } | undefined,
  emitUpdateAfter = false
) {
  const scope = traceScope();
  const trace = openTrace(traceId);
  const sink = wrapWithRedactions(trace.recorder, redactor);
  const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5_000, trace: scope.source });
  let sessionId = "";
  const socket = {
    send: (raw: string) => {
      const sent = JSON.parse(raw) as { type: string; payload: { commandId: string } };
      if (sent.type !== "server.execute_action") return;
      const commandId = sent.payload.commandId;
      setTimeout(() => {
        const answer = JSON.stringify({
          id: `res.${commandId}`,
          type: "client.action_result",
          protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
          timestamp: 1_700_000_000_000,
          payload: {
            commandId,
            status: "succeeded",
            payload: { at: "aisle-1" },
            snapshot: { elements: [{ attributes: { "data-token": "secret-like-token-123" } }] }
          }
        });
        gateway.receiveRaw(sessionId, answer).catch(() => undefined);
        if (emitUpdateAfter) {
          gateway.receiveRaw(sessionId, stateUpdate({ note: "secret-update" })).catch(() => undefined);
        }
      }, 1);
    }
  };
  sessionId = gateway.connect({ socket }).sessionId;
  await gateway.receiveRaw(sessionId, message("client.hello", {
    clientId: "client.incidental",
    clientType: "extension",
    name: "client.incidental",
    version: "1.0.0",
    capabilities: [ACTIONS],
    metadata: { domainId: "example.domain" }
  }));
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === sessionId);
  if (pairing) await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.incidental" });
  await scope.within(sink, () => gateway.executeAction(sessionId, PICK)).result;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await sink.close({ terminationReason: "completed", terminationDetail: null });
  await gateway.close();
  return trace;
}

const domain: ClientGatewayTraceStateDomain = {
  ...fakeDomain,
  readAnswer: (answer) => fakeDomain.readAnswer(answer === null ? null : { ...(answer.payload as object), status: answer.status }),
  computeRead: () => null
};

async function replayCommand(traceId: string, store: ReturnType<typeof openTrace>["store"]) {
  const scope: ClientGatewayChannelScopeSource & { enter(id: string | undefined): void } = (() => {
    let current: string | undefined;
    return { current: () => current, enter: (id) => { current = id; } };
  })();
  const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5_000, channelScope: scope });
  const port: ClientGatewayTraceMatcherGateway = {
    attachScopedSession: (attach) => gateway.attachScopedSession(attach),
    receiveRaw: (sessionId, text) => gateway.receiveRaw(sessionId, text),
    receiveTraceArtifact: (sessionId, upload) => gateway.receiveTraceArtifact(sessionId, upload)
  };
  const engine = await ClientGatewayTraceStateEngine.load({
    store,
    traceId,
    gateway: port,
    clock: { advance: async () => undefined },
    contractVersions: { protocol: CLIENT_GATEWAY_PROTOCOL_VERSION },
    domain
  });
  const session = engine.attach("scope.state");
  let result: ClientGatewayActionResult;
  scope.enter("scope.state");
  try {
    result = await gateway.executeAction(session.sessionId, PICK).result;
  } finally {
    scope.enter(undefined);
  }
  await engine.settled();
  const report = engine.report();
  await gateway.close();
  return { result, report };
}

describe("incidental view redactions in trace-state", () => {
  it("recovers structured inbound events whose redactions sit strictly in payload.snapshot or payload.metadata", () => {
    const value = {
      id: "r1",
      type: "client.action_result",
      protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
      payload: {
        commandId: "c1",
        status: "succeeded",
        payload: { ok: true },
        snapshot: { elements: [{ attributes: { "data-token": "[withheld: secret]" } }] },
        metadata: { token: "[withheld: secret]" }
      }
    };
    const recoverable = makeEvent(2, "inbound", "client.action_result", { encoding: "json", value }, [
      { path: "/payload/snapshot/elements/0/attributes/data-token", reason: "credential" },
      { path: "/payload/metadata/token", reason: "credential" }
    ]);
    const read = clientGatewayTraceStateReadableInboundEvent(recoverable);
    expect(read).toBeDefined();
    expect(JSON.parse(read!.text)).toEqual(value);

    for (const blockedPath of ["", "payload.text", "/payload", "/payload/extracted/0/title", "/payload/validation/detail", "/payload/failure/message"]) {
      const refused = makeEvent(2, "inbound", "client.action_result", { encoding: "json", value }, [
        { path: blockedPath, reason: "credential" }
      ]);
      expect(clientGatewayTraceStateReadableInboundEvent(refused), blockedPath).toBeUndefined();
    }
  });

  it("keeps recorded calls readable on snapshot/metadata redactions while rejecting substantive input or result redactions", () => {
    const command = makeEvent(1, "outbound", "server.execute_action", {
      encoding: "json",
      value: { payload: { commandId: "c1", actionType: "pick", parameters: { text: "stainless steel electric kettle" } } }
    });
    const incidentalAnswer = makeEvent(2, "inbound", "client.action_result", {
      encoding: "json",
      value: {
        payload: {
          commandId: "c1",
          status: "succeeded",
          snapshot: { elements: [{ attributes: { href: "[withheld: secret]" } }] }
        }
      }
    }, [{ path: "/payload/snapshot/elements/0/attributes/href", reason: "credential" }], { commandId: "c1" });

    const okCalls = clientGatewayTraceStateRecordedCalls([command, incidentalAnswer]);
    expect(okCalls.calls[0]).toMatchObject({ redacted: false, answer: { commandId: "c1", status: "succeeded" } });

    const commandParamRedacted = makeEvent(1, "outbound", "server.execute_action", {
      encoding: "json",
      value: { payload: { commandId: "c1", actionType: "pick", parameters: { text: "[withheld: secret]" } } }
    }, [{ path: "/payload/parameters/text", reason: "secret" }]);
    const paramCalls = clientGatewayTraceStateRecordedCalls([commandParamRedacted, incidentalAnswer]);
    expect(paramCalls.calls[0]?.redacted).toBe(true);

    const withheldUpdate = makeEvent(3, "inbound", "client.state_update", { encoding: "json", value: {} }, [{ path: "", reason: "secret" }]);
    expect(clientGatewayTraceStateSightAt(withheldUpdate, { sightOf: () => ({ position: "a", state: {} }) })).toBeNull();
  });

  it("replays an action cleanly when its recorded snapshot and an async state update were screened, while still rejecting redacted command parameters", async () => {
    const cleanReplayTrace = await recordTraceWithRedaction("trace.incidental.clean", (input) => {
      if (input.messageType === "client.action_result" && input.payload.encoding === "text") {
        const parsed = JSON.parse(input.payload.text) as Record<string, unknown>;
        const payload = parsed.payload as Record<string, unknown>;
        return {
          payload: {
            encoding: "json",
            value: {
              ...parsed,
              payload: { ...payload, snapshot: { elements: [{ attributes: { "data-token": "[withheld: secret]" } }] } }
            }
          },
          redactions: [{ path: "/payload/snapshot/elements/0/attributes/data-token", reason: "credential" }]
        };
      }
      if (input.messageType === "client.state_update") {
        return {
          payload: { encoding: "json", value: "[withheld: secret]" },
          redactions: [{ path: "", reason: "credential" }]
        };
      }
      return undefined;
    }, true);

    const clean = await replayCommand(cleanReplayTrace.traceId, cleanReplayTrace.store);
    expect(clean.result).toMatchObject({ status: "succeeded", payload: { at: "aisle-1" } });
    expect(clean.report.gaps).toEqual([]);
    expect(clean.report.verdict.verdict).toBe("pass");

    const blockedReplayTrace = await recordTraceWithRedaction("trace.incidental.blocked", (input) => {
      if (input.messageType === "client.action_result" && input.payload.encoding === "text") {
        const parsed = JSON.parse(input.payload.text) as Record<string, unknown>;
        const payload = parsed.payload as Record<string, unknown>;
        return {
          payload: {
            encoding: "json",
            value: {
              ...parsed,
              payload: { ...payload, payload: { at: "[withheld: secret]" } }
            }
          },
          redactions: [{ path: "/payload/payload/at", reason: "secret" }]
        };
      }
      return undefined;
    });

    const blocked = await replayCommand(blockedReplayTrace.traceId, blockedReplayTrace.store);
    expect(blocked.result).toMatchObject({ status: "failed", failure: { code: "redacted_input" } });
    expect(blocked.report.gaps[0]?.reason).toBe("redacted_input");
    expect(clean.report.matchedOperations).toHaveLength(1);
  });
});
