// @fluxiq-test-group real-sql
// A hosted member's FluxNode runs (t1114 B12): with only the predefined member policy (`FluxIQUserAccess`) deciding
// each FluxNode endpoint on the workspace, as the panel's mount does, a member starts and follows their own run, and
// another member of the same workspace, though IAM lets them follow runs too, reaches nothing of it: the FluxNode
// service answers each person only about the runs they started. The real runner on the lending library with a
// scripted model (`fluxNodeLane`). No live model, no browser, no money.
import { parseFluxNodeEventFrame, type FluxNodeApiEndpoint, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { compileIamPolicySet, evaluateIamRequest } from "../platform/iam/evaluate/index.ts";
import { iamPrincipalFrn, iamWorkspaceFrn } from "../platform/iam/frn/index.ts";
import { IAM_USER_ACCESS } from "../platform/iam/predefined/index.ts";
import { mountFluxNodeRequest, type FluxNodeMountPorts } from "../server/fluxnode-api/index.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const WS = "tenant-a";
const BASE = "https://panel.example.test/api/fluxnode/v1";
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };

/**
 * The action the panel decides each FluxNode endpoint this test calls by (the web app's route IAM table), on the
 * workspace FRN. Any other endpoint has no action here, and is refused.
 */
function actionOf(endpoint: FluxNodeApiEndpoint, method: string): string | undefined {
  const actions: Partial<Record<FluxNodeApiEndpoint, string>> = {
    specs: "studio:CreateFluxNodeSpec",
    runs: method === "POST" ? "studio:CreateFluxNodeRun" : "studio:ListFluxNodeRuns",
    run: "studio:GetFluxNodeRun",
    runEvents: "studio:FollowFluxNodeRun",
    runEvidence: "studio:GetFluxNodeRunEvidence",
    runAnswers: "studio:AnswerFluxNodeRun",
    runStop: "studio:StopFluxNodeRun",
    runControl: "studio:ControlFluxNodeRun",
    fluxNodeExport: "studio:ExportFluxNodeFlow",
    flowExport: "studio:ExportFluxNodeFlowById"
  };
  return actions[endpoint];
}

/** Two members of one hosted workspace, each with a paired client, decided by the member policy alone. */
function memberPorts(lane: Awaited<ReturnType<typeof fluxNodeLane>>): FluxNodeMountPorts {
  const people: Record<string, string> = { "pair-ana": "user.ana", "pair-bo": "user.bo" };
  return {
    sessionIdOf: () => null,
    panelOrigin: () => "https://panel.example.test",
    select: async ({ credential, endpoint, method }) => {
      const userId = credential.kind === "panel-session" ? undefined : people[credential.token];
      if (!userId) return { ok: false, refusal: { status: 401, message: "Authentication required" } };
      const principal = { type: "user" as const, id: userId, workspaceId: WS, frn: iamPrincipalFrn("user", WS, userId) };
      const policies = compileIamPolicySet({ identity: [IAM_USER_ACCESS], guardrails: [], sessions: [], boundary: null }, principal, WS);
      const action = actionOf(endpoint, method);
      const decision = action === undefined ? "deny" : evaluateIamRequest(policies, principal, action, [{ frn: iamWorkspaceFrn(WS) }], { workspaceId: WS, origin: "extension-chat", currentTimeMs: 0 }).decision;
      if (decision !== "allow") return { ok: false, refusal: { status: 403, message: "Forbidden" } };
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

describe("a hosted member's FluxNode runs under the member policy", () => {
  it("lets a member start, follow, read and list their own run, and another member reach nothing of it", async () => {
    const lane = await fluxNodeLane(cleanups);
    const mount = memberPorts(lane);
    lane.arm({ taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] });
    const started = await mountFluxNodeRequest(as("pair-ana", "/runs", { spec: findLoansSpec({ hasCheck: false, options: { judge: "off" } }), inputs: { title: "Atlas" } }), mount);
    expect(started.status).toBe(200);
    const { runId } = await started.json() as { runId: string };
    const followed = await mountFluxNodeRequest(as("pair-ana", `/runs/${runId}/events`), mount);
    expect(followed.status).toBe(200);
    expect(eventsOf(await followed.text()).at(-1)).toMatchObject({ type: "ended", result: { runId, status: "achieved" } });
    expect(await (await mountFluxNodeRequest(as("pair-ana", `/runs/${runId}`), mount)).json()).toMatchObject({ runId, state: "achieved" });
    expect(await (await mountFluxNodeRequest(as("pair-ana", "/runs?limit=20"), mount)).json()).toMatchObject({ runs: [{ runId }] });
    expect((await mountFluxNodeRequest(as("pair-ana", `/runs/${runId}/evidence`), mount)).status).toBe(200);

    // The other member passes IAM on every run endpoint, and the service answers that the run does not exist.
    const unknown = async (response: Response) => {
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "unknown_run" } });
    };
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}`), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/events`), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/evidence`), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/answers`, { type: "check_answer", eventId: "evt_1", pass: true }), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/stop`, {}), mount));
    await unknown(await mountFluxNodeRequest(as("pair-bo", `/runs/${runId}/control`, { action: "take_over" }), mount));
    expect(await (await mountFluxNodeRequest(as("pair-bo", "/runs?limit=20"), mount)).json()).toEqual({ runs: [] });
  });
});
