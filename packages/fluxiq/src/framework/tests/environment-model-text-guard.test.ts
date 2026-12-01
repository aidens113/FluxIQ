// @fluxiq-test-group real-sql
// The guard on what a model may read of an environment (environment-definition
// plan, phase 1): a FluxNode on the made-up kiosk runs through Core's real engine
// (`./kiosk-fluxnode-lane.ts`) on controls that carry marker values in a secret
// attribute, in a declared attribute the model is not shown, and in one the kiosk
// never declared (`./sentinel-world.ts`). The runs explore, save a Flow,
// replay it judged, break it and repair it from the saved steps, and a recording
// is made. No marker may appear in any request the model receives or in any event
// the program receives; the secret may appear in nothing the instance stores.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { environmentViewUpdate } from "../../../../client-gateway-websocket/src/index.ts";
import type { JsonObject, JsonValue } from "../../core/index.ts";
import { automationStudioLlmResolverWithDomainInstructions, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../runtime/llm/index.ts";
import { KIOSK_OWNER, kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision, type KioskLane } from "./kiosk-fluxnode-lane.ts";
import { kioskEnvironment } from "../environments/tests/made-up-environment.ts";
import { kioskSentinelWorld } from "./sentinel-world.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const world = kioskSentinelWorld();
const { secret, declared, undeclared } = world.sentinels;
const MARKERS = [secret, declared, undeclared];

const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };

const BUY: readonly KioskDecision[] = [
  NO_DATA,
  (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") }),
  (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
  (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }),
  kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")
];

/** The newest view text a request carries. */
function newestView(request: AutomationStudioLlmTaskRequest): string {
  const views: string[] = [];
  const walk = (value: JsonValue | undefined): void => {
    if (Array.isArray(value)) {
      for (const each of value) walk(each);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    for (const [key, inner] of Object.entries(value)) {
      if (key === "view" && typeof inner === "string") views.push(inner);
      else walk(inner);
    }
  };
  walk(request.context as unknown as JsonValue);
  return views.at(-1) ?? "";
}

/** A model repairing the saved Flow where it broke: pay with the renamed control, press Done, then finish. */
function repairing(): KioskDecision[] {
  let paid = false;
  let done = false;
  const decide = (request: AutomationStudioLlmTaskRequest): JsonObject => {
    const view = newestView(request);
    if (JSON.stringify(request.context).includes("processing_declaration_missing")) return NO_DATA;
    if (!paid && view.includes("\"Confirm payment\"")) {
      paid = true;
      return kioskAction("pay-renamed", "pay", { target: shownId(request, "Confirm payment"), amount: 18 }, ["move_money"]);
    }
    if (!done && view.includes("\"Done\"")) {
      done = true;
      return kioskAction("done-again", "tap", { target: shownId(request, "Done") });
    }
    return kioskComplete("Bought one Night ferry ticket with the renamed control and went back to the ticket list.");
  };
  return Array.from({ length: 10 }, () => decide);
}

/** Each marker found in `text`, ignoring case. */
function markersIn(text: string, markers: readonly string[] = MARKERS): string[] {
  const lower = text.toLowerCase();
  return markers.filter((marker) => lower.includes(marker.toLowerCase()));
}

/** Every file under `root` that holds `marker`, read as bytes. */
async function filesHolding(root: string, marker: string): Promise<string[]> {
  const found: string[] = [];
  const needle = Buffer.from(marker, "utf8");
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if ((await readFile(file)).includes(needle)) found.push(path.relative(root, file));
  }
  return found;
}

/** The saved target the Flow keeps for a control carrying the non-shown value: its identity record. */
function savedTarget(value: JsonValue): { attributes: JsonObject } {
  const found = savedTargetIn(value);
  if (!found) throw new Error("the saved Flow holds no target with the non-shown value");
  return found;
}

function savedTargetIn(value: JsonValue): { attributes: JsonObject } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const inner = Array.isArray(value) ? value : Object.values(value);
  if (!Array.isArray(value)) {
    const attributes = value.attributes;
    if (typeof attributes === "object" && attributes !== null && !Array.isArray(attributes) && String(attributes.handle ?? "").includes(declared)) return { attributes };
  }
  return inner.map(savedTargetIn).find((each) => each !== undefined);
}

/** `base` with `shapes` added to its context, as the provider the instance resolves for the kiosk's work receives it. */
async function sendThroughKiosk(lane: KioskLane, base: AutomationStudioLlmTaskRequest, shapes: JsonObject): Promise<AutomationStudioLlmTaskRequest> {
  const binding = lane.fluxiq.runtimeBundles.forRuntime(kioskEnvironment.runtime)?.evidence;
  if (!binding) throw new Error("the kiosk's evidence runtime is not registered");
  const received: AutomationStudioLlmTaskRequest[] = [];
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "capture", model: "capture-1" },
    runTask: async (request) => {
      received.push(request);
      return { ok: true };
    }
  };
  const resolved = await automationStudioLlmResolverWithDomainInstructions(() => provider, () => binding)!({});
  await resolved.runTask({ ...base, context: { ...base.context, shapes } as unknown as AutomationStudioLlmTaskRequest["context"] });
  return received[0]!;
}

async function runAll(lane: KioskLane) {
  const explored = await lane.run({ spec: kioskSpec() }, { script: BUY });
  const replayed = await lane.run({ name: "kiosk.night-ferry" });
  const repaired = await lane.run({ name: "kiosk.night-ferry" }, { script: repairing() });
  return { explored, replayed, repaired };
}

describe("an environment's model never reads what it does not show", () => {
  it("sends no secret, undeclared or non-shown value to the model, and emits none, through exploration, a saved Flow, a repair and the judge", async () => {
    const lane = await kioskLane(cleanups, { screens: world.screens, on: world.on });
    const { explored, replayed, repaired } = await runAll(lane);

    // The runs took the paths the guard is about.
    expect(explored.result).toMatchObject({ path: "explored", status: "achieved" });
    expect(explored.judgeCalls.length).toBeGreaterThan(0);
    expect(replayed.result).toMatchObject({ path: "replayed", status: "achieved" });
    expect(replayed.judgeCalls.length).toBeGreaterThan(0);
    expect(repaired.decisions.length).toBeGreaterThan(0);
    expect(repaired.decisions.some((request) => JSON.stringify(request.context).includes("core.flow_draft"))).toBe(true);
    expect(lane.client.performed().map((act) => act.refs.target)).toContain("r-confirm-third");

    // The markers are really in play: the saved Flow keeps the declared and undeclared values as the target's identity.
    const exported = await lane.fluxNodes.exportFlow(KIOSK_OWNER, "kiosk.night-ferry", { pin: false });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(markersIn(JSON.stringify(exported.value))).toEqual([declared, undeclared]);

    // No request the model received carries any of them.
    const leaks = lane.requests.map((request, index) => ({ index, kind: request.taskKind, found: markersIn(JSON.stringify(request)) })).filter((each) => each.found.length > 0);
    expect(leaks).toEqual([]);
    expect(lane.requests.length).toBeGreaterThan(0);

    // No event the program received carries any of them.
    for (const run of [explored, replayed, repaired]) expect(markersIn(JSON.stringify(run.events))).toEqual([]);
    for (const run of [explored, replayed, repaired]) expect(markersIn(JSON.stringify(run.result))).toEqual([]);

    // The same holds for a request carrying the saved target in a shape no Core path writes today, sent through the
    // provider the instance resolves for the kiosk's work: whatever wraps or re-writes a record, nothing it hides arrives.
    const saved = savedTarget(exported.value as unknown as JsonValue);
    const sent = await sendThroughKiosk(lane, repaired.decisions.at(-1)!, {
      extraKey: { ...saved, version: 1 },
      flatMap: { ...saved.attributes },
      reEncoded: JSON.stringify({ inner: JSON.stringify(saved) }),
      otherQuoting: `target=${JSON.stringify(saved).replace(/"/gu, "'")}`,
      otherCasing: { Attributes: saved.attributes },
      // No record shape at all: only a value a view the client sent holds and the model is never shown.
      bare: { note: `about ${undeclared}` }
    });
    expect(markersIn(JSON.stringify(sent))).toEqual([]);
    expect(sent.context).toMatchObject({ shapes: { flatMap: expect.stringContaining("withheld"), bare: { note: expect.stringContaining("withheld") } } });
  });

  it("stores no secret value in a recording made while the client reports controls that carry one", async () => {
    const lane = await kioskLane(cleanups, { screens: world.screens, on: world.on });
    await lane.run({ spec: kioskSpec() }, { script: BUY });
    const program = lane.fluxiq.programs.automationStudio;
    const project = await program.createProject({ name: "Kiosk recording", domainId: "kiosk" });
    const recordingId = "recording.kiosk.sentinel";
    const pay = world.screens.checkout!.nodes.find((node) => node.attributes.role === "group")!.children![0]!;
    await lane.send("client.start_recording", { recordingId, projectId: project.id, domainId: "kiosk", description: "A person pays for a ticket." });
    await lane.send("client.state_update", environmentViewUpdate(kioskEnvironment, world.screens.checkout!) as unknown as JsonObject);
    await lane.send("client.recording_event", { recordingId, domainId: "kiosk", eventType: "pressed", payload: { node: pay as unknown as JsonObject } });
    await lane.send("client.stop_recording", { recordingId, projectId: project.id });

    const recording = await program.getRecordingSession(recordingId, project.id);
    expect(recording.timeline.length).toBeGreaterThan(0);
    expect(markersIn(JSON.stringify(recording), [secret])).toEqual([]);
    // Nothing the instance wrote anywhere holds the secret.
    expect(await filesHolding(lane.fluxiq.paths.root, secret)).toEqual([]);
  });
});
