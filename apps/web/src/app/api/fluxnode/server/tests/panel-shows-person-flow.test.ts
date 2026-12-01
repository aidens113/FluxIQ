// @fluxiq-test-group real-sql
// A chat request through the panel's authenticated FluxNode mount (t1114 phase C, brief p1b): a signed-in person's chat
// turn, as Core's chat makes its run request, saves its Flow in that person's own project, and the panel's own project
// and Flow reads (the program route's `projects`, `list-flows` and `get-flow`, which the Projects and Flows pages call)
// show it to them; the same request from their paired client replays it with no model call into the same Flow.
// Another person of the same workspace, signed in with the hosted member policy, sees neither the project nor the Flow
// nor the run. Everything that decides is real: the panel's routes (`../../v1/[...path]/route`, the program route),
// its session and paired-client proof and IAM over the multi-tenant fixture (`route-runtime`), Core's program registry
// with the automation-studio endpoints and project ownership, and the FluxNode runner on the lending library with a
// scripted model (Core's `library-lane.ts`). No live model, no browser, no money.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAutomationStudioApi } from "../../../../../../../../packages/fluxiq/src/programs/automation-studio/api/handlers/index.ts";
import { automationStudioPersonProject } from "../../../../../../../../packages/fluxiq/src/programs/automation-studio/api/index.ts";
import { automationStudioConversationFluxNodeSpecRequest } from "../../../../../../../../packages/fluxiq/src/runtime/conversations/fluxnodes/index.ts";
import { complete } from "../../../../../../../../packages/fluxiq/src/framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans, fluxNodeLane } from "../../../../../../../../packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { FLUXIQ_SESSION_COOKIE } from "../../../../../lib/session-cookie";
import { resetRouteRuntime, runtime } from "../../../../../lib/workspaces/routes/tests/route-runtime";
import { GET as programGet, POST as programPost } from "../../../programs/[programId]/[endpoint]/route";
import { GET as mountGet, POST as mountPost } from "../../v1/[...path]/route";

const panel = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (panel.cookie ? { value: panel.cookie } : undefined) }) }));
vi.mock("../../../../../lib/fluxiq", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { getFluxIQWorkspaces: () => runtime.manager, getFluxIQWebRuntimeStatus: runtime.presenter, isCurrentFluxIQPrimary: (instance: unknown) => instance === runtime.primary, getFluxIQAfterReload: async () => runtime.primary };
});
vi.mock("../../../../../server/provisioning-listener", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { getPlatformServices: async () => ({ store: runtime.store }) };
});
vi.mock("../../../../../server/browser-trust", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { resolveServiceClientHttpRoute: runtime.resolveBrowser };
});

vi.setConfig({ testTimeout: 180_000 });

const PANEL = "https://panel.example.test";
const WORDS = "List my loans whose title has Atlas in it.";
/** What the chat's reading of the message declared of its data, sent with the run, so the model declares nothing. */
const PROCESSING = { process: { columns: ["title", "due"] } };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
beforeEach(async () => {
  await resetRouteRuntime();
  panel.cookie = undefined;
  // One hosted workspace, two members on the predefined member policy: person-b is moved into person-a's workspace.
  runtime.policies.set("tenant-a", "user");
  runtime.memberships.set("person-b", [{ userId: "person-b", workspaceId: "tenant-a", status: "active", createdAtMs: 1 }]);
});

type Credential = { cookie: string } | { bearer: string };

function mountRequest(path: string, as: Credential, body?: unknown): Request {
  const headers = new Headers();
  if ("cookie" in as) headers.set("cookie", `${FLUXIQ_SESSION_COOKIE}=${as.cookie}`);
  else headers.set("authorization", `Bearer ${as.bearer}`);
  if (body === undefined) return new Request(`${PANEL}/api/fluxnode/v1${path}`, { headers });
  if ("cookie" in as) headers.set("origin", PANEL);
  headers.set("content-type", "application/json");
  return new Request(`${PANEL}/api/fluxnode/v1${path}`, { method: "POST", headers, body: JSON.stringify(body) });
}

/** A run's result as these assertions read it; the whole result is matched as the stream carries it. */
type RunResult = { runId: string; flowId: string; status: string; cost: { calls: number } };
/** One server-sent event of a run, as its `data:` line carries it. */
type RunEvent = { type: string; runId: string; seq: number; result?: RunResult };

/** The events of a `text/event-stream` body: each frame's `data:` lines, joined and read as JSON. */
function eventsOf(text: string): RunEvent[] {
  return text.split("\n\n").flatMap((frame) => {
    const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice("data:".length).trim());
    return data.length === 0 ? [] : [JSON.parse(data.join("\n")) as RunEvent];
  });
}

/** Starts a run through the panel's mount as `as` and follows it there to its end. */
async function runThroughMount(as: Credential, body: unknown): Promise<{ events: RunEvent[]; result: RunResult }> {
  const started = await mountPost(mountRequest("/runs", as, body));
  expect(started.status).toBe(200);
  const { runId } = await started.json() as { runId: string };
  const followed = await mountGet(mountRequest(`/runs/${runId}/events`, as));
  expect(followed.status).toBe(200);
  const events = eventsOf(await followed.text());
  const ended = events.at(-1);
  if (ended?.type !== "ended" || ended.result === undefined) throw new Error(`the run's stream did not end with its result: ${JSON.stringify(events.map((event) => event.type))}`);
  return { events, result: ended.result };
}

/** One of the panel's program reads, as the Projects and Flows pages make it, signed in as `cookie`. */
async function panelRead(cookie: string, endpoint: string, payload?: Record<string, unknown>): Promise<{ status: number; body: { ok: boolean; payload?: Record<string, unknown>; error?: string } }> {
  panel.cookie = cookie;
  const url = `${PANEL}/api/programs/automation-studio/${endpoint}?domainId=library`;
  const params = { params: Promise.resolve({ programId: "automation-studio", endpoint }) };
  const headers = { cookie: `${FLUXIQ_SESSION_COOKIE}=${cookie}`, origin: PANEL, "content-type": "application/json" };
  const response = payload === undefined
    ? await programGet(new Request(url, { headers }), params)
    : await programPost(new Request(url, { method: "POST", headers, body: JSON.stringify(payload) }), params);
  return { status: response.status, body: await response.json() as { ok: boolean; payload?: Record<string, unknown> } };
}

describe("a chat request through the panel's mount", () => {
  it("saves its Flow in the person's own project, which the panel's reads show them and no other member", async () => {
    const lane = await fluxNodeLane(cleanups);
    const api = runtime.tenantA.programs.api;
    // No identity service: it only names a default owner for a project nobody owns, and every project here has its maker as owner.
    registerAutomationStudioApi(api, lane.service);
    Object.assign(runtime.tenantA.programs, { fluxNodes: lane.fluxNodes });

    // The person's own project, found or made the one way the chat finds it (`person-project.ts`), as the person.
    const ana: Parameters<typeof automationStudioPersonProject>[0]["actor"] = { userId: "person-a", sessionId: runtime.sessions.a, roleId: "operator", permissions: ["programs.read", "programs.write"], channel: "panel" };
    const home = await automationStudioPersonProject({ registry: api, actor: ana, domainId: "library", create: true });
    if (home === null) throw new Error("no project was made for the person");

    // The run request Core's chat makes of the person's turn (`runtime/conversations/fluxnodes/run-request.ts`).
    const made = automationStudioConversationFluxNodeSpecRequest(
      { projectId: home, runtime: "library", conversationId: "conversation.ana-1", taskProcessing: PROCESSING },
      { words: WORDS, startLocation: "library://account" },
      "turn.ana-1"
    );
    if ("problem" in made) throw new Error(made.problem);

    // Signed in to the panel: the run explores, is judged, and its Flow lives in the person's project.
    const exploring = lane.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const first = await runThroughMount({ cookie: runtime.sessions.a }, made.request);
    expect(first.result).toMatchObject({ status: "achieved", path: "explored", projectId: home, outputs: { records: [{ title: "Atlas of Rivers", due: "2030-01-01" }] } });
    const { flowId } = first.result;
    // Model calls: the read and the completion, then the judge's one call.
    expect(exploring.decisions()).toHaveLength(2);
    expect(exploring.judgeCalls()).toHaveLength(1);
    expect(first.result.cost.calls).toBe(exploring.asked().length);
    expect(first.result.cost.calls).toBe(3);
    // The person's own key paid, through their panel session.
    expect(lane.payers.every((payer) => JSON.stringify(payer) === JSON.stringify({ actorUserId: "person-a", actorSessionId: runtime.sessions.a }))).toBe(true);

    // From the person's paired client, the same chat request replays the same Flow with no model decision: its one
    // judged whole run, so the judge is asked once.
    const judging = lane.arm();
    const again = await runThroughMount({ bearer: "browser-a-token" }, { ...made.request, idempotencyKey: "turn.ana-2" });
    expect(again.result).toMatchObject({ status: "achieved", path: "replayed", projectId: home, flowId, verdict: { label: "confirmed", by: "judge" }, cost: { calls: 1 } });
    expect(judging.decisions()).toHaveLength(0);
    expect(judging.judgeCalls()).toHaveLength(1);
    // Signed in to the panel again, the next one replays it with no model call at all.
    const replaying = lane.arm();
    const third = await runThroughMount({ cookie: runtime.sessions.a }, { ...made.request, idempotencyKey: "turn.ana-3" });
    expect(third.result).toMatchObject({ status: "achieved", path: "replayed", projectId: home, flowId, cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(replaying.asked()).toHaveLength(0);

    // The panel's reads, as the person: their project is listed as theirs, and its Flow is listed and opens.
    const projects = await panelRead(runtime.sessions.a, "projects");
    expect(projects.status).toBe(200);
    expect(projects.body.payload?.projects).toEqual(expect.arrayContaining([expect.objectContaining({ id: home, ownerUserId: "person-a" })]));
    const flows = await panelRead(runtime.sessions.a, "list-flows", { projectId: home });
    expect(flows.status).toBe(200);
    expect(JSON.stringify(flows.body.payload?.flows)).toContain(flowId);
    const opened = await panelRead(runtime.sessions.a, "get-flow", { projectId: home, flowId });
    expect(opened.status).toBe(200);
    expect(opened.body.payload).toMatchObject({ flow: { flowId, metadata: { fluxNode: { name: made.name } } } });

    // Another member of the same workspace: the project is not listed, its Flow neither lists nor opens, and no run shows.
    const theirs = await panelRead(runtime.sessions.b, "projects");
    expect(theirs.status).toBe(200);
    expect(JSON.stringify(theirs.body.payload?.projects ?? [])).not.toContain(home);
    const listed = await panelRead(runtime.sessions.b, "list-flows", { projectId: home });
    expect(listed.status).toBe(403);
    expect(JSON.stringify(listed.body)).not.toContain(flowId);
    const refused = await panelRead(runtime.sessions.b, "get-flow", { projectId: home, flowId });
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).not.toContain(made.name);
    const runs = await mountGet(mountRequest("/runs?limit=20", { cookie: runtime.sessions.b }));
    expect(runs.status).toBe(200);
    expect(await runs.json()).toEqual({ runs: [] });
    const unknown = await mountGet(mountRequest(`/runs/${first.result.runId}`, { cookie: runtime.sessions.b }));
    expect(unknown.status).toBe(404);
    // And the person still lists all three of their runs.
    const own = await mountGet(mountRequest("/runs?limit=20", { cookie: runtime.sessions.a }));
    expect((await own.json() as { runs: { runId: string }[] }).runs.map((run) => run.runId).sort()).toEqual([first.result.runId, again.result.runId, third.result.runId].sort());
  });
});
