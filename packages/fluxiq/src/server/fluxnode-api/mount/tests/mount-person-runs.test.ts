// @fluxiq-test-group real-sql
// The FluxNode API mounted for signed-in people (t1114 B5) over the real runner on the lending library with a scripted
// model (`fluxNodeLane`): a person starts and follows their run through the mount as themselves, and another person,
// though signed in with every permission, can neither read, follow, answer, stop nor take over that run, nor see it
// listed, nor read its evidence. No live model, no browser, no money.
import { parseFluxNodeEventFrame, parseFluxNodeRunEvidence, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { mountFluxNodeRequest, type FluxNodeMountPorts } from "../mount-fluxnode-request.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const BASE = "https://panel.example.test/api/fluxnode/v1";
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };

/** Two paired clients, each its person's, on one workspace's service. */
function ports(lane: Awaited<ReturnType<typeof fluxNodeLane>>): FluxNodeMountPorts {
  const people: Record<string, string> = { "pair-ana": "user.ana", "pair-bo": "user.bo" };
  return {
    sessionIdOf: () => null,
    panelOrigin: () => "https://panel.example.test",
    select: async ({ credential }) => {
      const userId = credential.kind === "panel-session" ? undefined : people[credential.token];
      if (!userId) return { ok: false, refusal: { status: 401, message: "Authentication required" } };
      return { ok: true, selection: { service: lane.fluxNodes, actorUserId: userId, actorSessionId: `session.${userId}`, revalidate: async () => true, release: () => undefined } };
    }
  };
}

function as(token: string, path: string, body?: unknown): Request {
  return new Request(`${BASE}${path}`, body === undefined
    ? { headers: { authorization: `Bearer ${token}` } }
    : { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
}

function eventsOf(text: string): FluxNodeRunEvent[] {
  return text.split("\n\n").filter((frame) => frame.includes("data:")).flatMap((frame) => {
    const parsed = parseFluxNodeEventFrame(`${frame}\n\n`);
    return parsed.ok ? [parsed.value] : [];
  });
}

describe("a person's run through the mount", () => {
  it("is theirs alone: the other person reads, follows, answers, stops and takes over nothing, and sees nothing listed", async () => {
    const lane = await fluxNodeLane(cleanups);
    const mount = ports(lane);
    lane.arm({ taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] });
    const started = await mountFluxNodeRequest(as("pair-ana", "/runs", { spec: findLoansSpec({ hasCheck: false, options: { judge: "off" } }), inputs: { title: "Atlas" } }), mount);
    expect(started.status).toBe(200);
    const { runId } = await started.json() as { runId: string };
    const followed = eventsOf(await (await mountFluxNodeRequest(as("pair-ana", `/runs/${runId}/events`), mount)).text());
    expect(followed.at(-1)).toMatchObject({ type: "ended", result: { runId, status: "achieved" } });
    expect(lane.payers.length).toBeGreaterThan(0);
    expect(lane.payers.every((payer) => JSON.stringify(payer) === JSON.stringify({ actorUserId: "user.ana", actorSessionId: "session.user.ana" }))).toBe(true);

    const unknown = async (response: Response) => {
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "unknown_run" } });
    };
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}`), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/events`), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/answers`, { type: "check_answer", eventId: "evt_1", pass: true }), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/stop`, {}), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/control`, { action: "take_over" }), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/evidence`), mount));
    expect(await (await mountFluxNodeRequest(as("pair-bo", "/runs?limit=20"), mount)).json()).toEqual({ runs: [] });

    expect(await (await mountFluxNodeRequest(as("pair-ana", `/runs/${runId}`), mount)).json()).toMatchObject({ runId, state: "achieved" });
    const evidence = await mountFluxNodeRequest(as("pair-ana", `/runs/${runId}/evidence`), mount);
    expect(evidence.status).toBe(200);
    expect(parseFluxNodeRunEvidence(await evidence.json())).toMatchObject({ ok: true, value: { runId, state: "achieved", attempts: [{ route: "explore", status: "achieved" }] } });
    expect(await (await mountFluxNodeRequest(as("pair-ana", "/runs?limit=20"), mount)).json()).toMatchObject({ runs: [{ runId }] });
    const stranger = await mountFluxNodeRequest(as("pair-unknown", `/runs/${runId}`), mount);
    expect(stranger.status).toBe(401);
    expect(await stranger.json()).toMatchObject({ error: { code: "unauthenticated" } });
  });
});
