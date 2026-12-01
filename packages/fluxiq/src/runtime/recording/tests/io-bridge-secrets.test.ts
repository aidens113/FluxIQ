// @fluxiq-test-group real-sql
// The IO recorder keeps no environment node's secret value, whoever hands it
// the event: a state input's observation and a bound action's parameters and
// kept input payload hold the secret's name only. Synthetic values only.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../core/index.ts";
import { createEnvelope, defineInput, defineOutput, IoRegistry } from "../../../io/index.ts";
import { AutomationStudioService } from "../../../framework/automation-service/service.ts";
import { AutomationStudioIoRecorder } from "../io-bridge.ts";

const SECRET = "synthetic-secret-3307";

function codeNode(): JsonObject {
  return { ref: "r-code", attributes: { role: "field", text: "Code", value: SECRET }, secret: ["value"] };
}

function kioskIo(): IoRegistry {
  const io = new IoRegistry();
  io.register({
    domainId: "kiosk",
    inputs: [
      defineInput({ definition: { id: "kiosk.view", title: "Screen", role: "state" }, mode: "stream" }),
      defineInput({
        definition: { id: "kiosk.recorded.type", title: "Recorded type", role: "action", outputId: "kiosk.type" },
        mode: "stream",
        outputBinding: { outputId: "kiosk.type", toPayload: (event) => (event.payload ?? {}) as JsonObject, recordInputPayload: true }
      })
    ],
    outputs: [defineOutput({ definition: { id: "kiosk.type", title: "Type" }, mode: "request", dispatch: (request) => ({ ok: true, outputId: request.outputId }) })]
  });
  return io;
}

describe("AutomationStudioIoRecorder and secret values", () => {
  it("records a state input and a bound action without the value", async () => {
    const service = new AutomationStudioService({ seedFixture: false });
    try {
      const recording = await service.createRecording({ recordingId: "recording.secrets", description: "Shows the steps the automation repeats.", startedAt: 1, initialState: { timestamp: 1, namespaces: {} } });
      const recorder = new AutomationStudioIoRecorder({ automationStudio: service, io: kioskIo(), domainId: "kiosk" });
      await recorder.recordInput(recording.recordingId, "kiosk.view", createEnvelope({ domainId: "kiosk", ioId: "kiosk.view", timestampMs: 2, payload: { view: { settled: true, nodes: [codeNode()] } } }));
      const updated = await recorder.recordInput(recording.recordingId, "kiosk.recorded.type", createEnvelope({ domainId: "kiosk", ioId: "kiosk.recorded.type", timestampMs: 3, payload: { target: codeNode(), text: "typed" } }));

      expect(updated.timeline).toHaveLength(2);
      expect(JSON.stringify(updated.timeline)).not.toContain(SECRET);
      expect(updated.timeline[1]).toMatchObject({ type: "action", parameters: { target: { ref: "r-code", attributes: { role: "field", text: "Code" }, secret: ["value"] }, text: "typed" } });
    } finally {
      await service.close();
    }
  });
});
