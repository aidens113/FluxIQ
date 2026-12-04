// Carrying on a run that waits, from the panel: the fields Core asks for, sent once as the run's secret inputs through the
// panel's own client, and nothing of what was typed left in React, the DOM, the console or a message.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeElement, withFakeDocument } from "@fluxiq/ui-components/testing";
import { replacePanelFluxNodeClient } from "../../panel-client";
import type { PanelRunResult } from "../../run-types";
import { fakeFluxNodeClient } from "../../tests/fake-fluxnode-client";
import { carryOnRun, loadWaitingRuns, WaitingRunCard, WaitingRuns } from "..";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const SECRET = "hunter22-secret";
const HANDLE = "resume.run-1-0000000000";
const logged = ["log", "info", "warn", "error", "debug"].map((name) => vi.spyOn(console, name as "log"));

afterEach(() => {
  replacePanelFluxNodeClient(null);
  expect(JSON.stringify(logged.map((spy) => spy.mock.calls))).not.toContain(SECRET);
});

/** A test with a document the form can build its fields in. */
const itShows = (name: string, body: () => Promise<void>): void => it(name, () => withFakeDocument(body));

const waiting = (over: Record<string, unknown> = {}): PanelRunResult => ({
  runId: "run-1", name: "library.renew", flowId: "f1", flowPath: "nodes/library.renew", status: "waiting_for_person", resumeHandle: HANDLE, waitingFor: "Give them again.", waitingReason: "person",
  verdict: { label: "unverified" }, path: "explored", cost: { calls: 1, tokens: 10, usd: 0.25 }, timings: { startedAt: 10, endedAt: 20, durationMs: 10 }, attemptId: "attempt-1",
  secretInputsNeeded: [{ name: "code", takes: "text" }, { name: "rows", takes: "json" }], ...over
}) as PanelRunResult;

async function mounted(element: React.ReactElement): Promise<{ renderer: ReactTestRenderer; hosts: FakeElement[] }> {
  const hosts: FakeElement[] = [];
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(element, { createNodeMock: (node) => {
      if (node.type !== "div") return null;
      const host = new FakeElement("div");
      hosts.push(host);
      return host;
    } });
  });
  return { renderer, hosts };
}

const fields = (host: FakeElement): FakeElement[] => host.byClass("secret-input");
const press = async (host: FakeElement): Promise<void> => {
  await act(async () => {
    host.byClass("secret-inputs-send")[0]!.dispatch("click");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
/** Everything React rendered and everything the form's own elements hold. (React 19 tells a ref as a prop; its element is read beside.) */
const held = (renderer: ReactTestRenderer, host: FakeElement): string => {
  const rendered = JSON.stringify(renderer.toJSON(), (key, value: unknown) => (key === "ref" ? undefined : value));
  return rendered + JSON.stringify(host.descendants().map((each) => [each.value, [...each.attributes], each.textContent]));
};

describe("a waiting run's card", () => {
  itShows("asks for exactly the inputs needed and carries the run on with them once, keeping none", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const carriedOn: string[] = [];
    const { renderer, hosts } = await mounted(<WaitingRunCard result={waiting()} onCarriedOn={(runId) => carriedOn.push(runId)} />);
    expect(renderer.root.findByType("p").children).toEqual(["Give them again."]);
    expect(renderer.root.findAllByType("button"), "no carry on without them").toEqual([]);
    expect(renderer.root.findAllByType("input"), "React renders no field").toEqual([]);
    const host = hosts[0]!;
    expect(fields(host).map((field) => field.getAttribute("type"))).toEqual(["password", "password"]);
    fields(host)[0]!.value = SECRET;
    fields(host)[1]!.value = `[{"password":"${SECRET}"}]`;
    await press(host);
    expect(client.resumed).toEqual([{ resumeHandle: HANDLE, secretInputs: { code: SECRET, rows: [{ password: SECRET }] } }]);
    expect(carriedOn).toEqual(["run-2"]);
    expect(held(renderer, host)).not.toContain(SECRET);
    await act(async () => renderer.unmount());
  });

  itShows("says what Core said was wrong and leaves the fields empty, and empties them as it leaves the page", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient({ refuseResume: { apiCode: "invalid_inputs", message: "The secret inputs given do not fit this run.", issues: [{ path: "/secretInputs/rows", code: "resume.secret_input_changed", message: 'Give the input "rows" as it was when this run started. Only its secret values may differ.' }] } }));
    const { renderer, hosts } = await mounted(<WaitingRunCard result={waiting()} onCarriedOn={() => { throw new Error("not carried on"); }} />);
    const host = hosts[0]!;
    fields(host)[0]!.value = SECRET;
    fields(host)[1]!.value = "{}";
    await press(host);
    expect(host.byClass("secret-inputs-said")[0]!.textContent).toBe('It could not be carried on. The secret inputs given do not fit this run. Give the input "rows" as it was when this run started. Only its secret values may differ.');
    expect(fields(host).map((field) => field.value)).toEqual(["", ""]);
    const code = fields(host)[0]!;
    code.value = SECRET;
    await act(async () => renderer.unmount());
    expect(code.value).toBe("");
  });

  itShows("carries on a wait that needs no secrets with one press, adds the budget of one that ran out, and shows nothing for a run that is over", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const plain = await mounted(<WaitingRunCard result={waiting({ secretInputsNeeded: undefined, waitingReason: "client", waitingFor: "Connect a Kiosk client, then carry this on." })} onCarriedOn={() => undefined} />);
    expect(plain.renderer.root.findByType("p").children).toEqual(["Connect a Kiosk client, then carry this on."]);
    await act(async () => { plain.renderer.root.findByType("button").props.onClick(); });
    expect(client.resumed).toEqual([{ resumeHandle: HANDLE }]);
    const spent = await mounted(<WaitingRunCard result={waiting({ status: "budget_out", waitingFor: undefined, waitingReason: undefined, secretInputsNeeded: [{ name: "code", takes: "text" }] })} onCarriedOn={() => undefined} />);
    expect(spent.hosts[0]!.byClass("secret-inputs-send")[0]!.textContent).toBe("Add $0.25 and carry on");
    fields(spent.hosts[0]!)[0]!.value = SECRET;
    await press(spent.hosts[0]!);
    expect(client.resumed[1]).toEqual({ resumeHandle: HANDLE, addBudgetUsd: 0.25, secretInputs: { code: SECRET } });
    const over = await mounted(<WaitingRunCard result={waiting({ status: "achieved", resumeHandle: undefined, waitingFor: undefined, secretInputsNeeded: undefined })} onCarriedOn={() => undefined} />);
    expect(over.renderer.toJSON()).toBeNull();
    for (const { renderer } of [plain, spent, over]) await act(async () => renderer.unmount());
  });

  it("answers a lost connection in words, never with what was sent", async () => {
    const client = fakeFluxNodeClient();
    (client as any).startRun = async () => { throw null; };
    replacePanelFluxNodeClient(client);
    expect(await carryOnRun(waiting(), { code: SECRET })).toEqual({ ok: false, sentence: "The run could not be carried on. Try again." });
  });
});

describe("the runs waiting for their secret inputs", () => {
  const run = (runId: string, startedAt: number, over: Record<string, unknown> = {}) => {
    const result = waiting({ runId, resumeHandle: `resume.${runId}-000000000`, timings: { startedAt, endedAt: startedAt + 5, durationMs: 5 }, ...over });
    return { runId, name: result.name, state: result.status, startedAt, endedAt: startedAt + 5, result: result as unknown as Record<string, unknown> };
  };

  it("are the person's, of one Flow where asked, without those a later run carried on", async () => {
    const runs = [
      run("run-5", 50, { attemptId: "attempt-5", flowId: "f2" }),
      run("run-4", 40, { status: "achieved", attemptId: "attempt-2", secretInputsNeeded: undefined, waitingFor: undefined, resumeHandle: undefined }),
      run("run-3", 30, { attemptId: undefined }),
      run("run-2", 20, { attemptId: "attempt-2" }),
      run("run-1", 10, { attemptId: "attempt-1", secretInputsNeeded: undefined })
    ];
    const client = fakeFluxNodeClient({ runs });
    expect((await loadWaitingRuns(client)).runs.map((each) => each.runId)).toEqual(["run-5", "run-3"]);
    expect((await loadWaitingRuns(client, { flowId: "f1" })).runs.map((each) => each.runId)).toEqual(["run-3"]);
  });

  it("leave out one a later run carried on, however many pages of its FluxNode's runs come before that run (t1131)", async () => {
    const runs = [
      ...Array.from({ length: 5 }, (_each, at) => run(`run-${9 - at}`, 90 - at * 10, { status: "achieved", attemptId: `attempt-${9 - at}`, secretInputsNeeded: undefined, waitingFor: undefined, resumeHandle: undefined })),
      run("run-4", 40, { status: "achieved", attemptId: "attempt-2", secretInputsNeeded: undefined, waitingFor: undefined, resumeHandle: undefined }),
      run("run-2", 20, { attemptId: "attempt-2" })
    ];
    expect((await loadWaitingRuns(fakeFluxNodeClient({ runs, pageSize: 2 }))).runs.map((each) => each.runId)).toEqual([]);
  });

  it("say so when the server gives the same page cursor twice, and never read round again (t1131)", async () => {
    const client = fakeFluxNodeClient({ runs: [run("run-2", 20, { attemptId: "attempt-2" })] });
    const listRuns = client.listRuns.bind(client);
    const repeating = { ...client, listRuns: async (query: Parameters<typeof client.listRuns>[0]) => (query?.name === undefined ? listRuns(query) : { runs: [], nextCursor: "page-2" }) };
    await expect(loadWaitingRuns(repeating)).rejects.toThrow("The server gave the runs page cursor page-2 twice.");
  });

  itShows("show each with its form, and one carried on is gone", async () => {
    const client = fakeFluxNodeClient({ runs: [run("run-3", 30, { attemptId: undefined })] });
    replacePanelFluxNodeClient(client);
    const { renderer, hosts } = await mounted(<WaitingRuns />);
    expect(renderer.root.findByType("strong").children).toEqual(["library.renew"]);
    fields(hosts[0]!)[0]!.value = SECRET;
    fields(hosts[0]!)[1]!.value = "1";
    await press(hosts[0]!);
    expect(client.resumed).toEqual([{ resumeHandle: "resume.run-3-000000000", secretInputs: { code: SECRET, rows: 1 } }]);
    expect(renderer.toJSON()).toBeNull();
    await act(async () => renderer.unmount());
  });

  it("are nothing on the page while there are none", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient());
    const { renderer } = await mounted(<WaitingRuns flowId="f1" />);
    expect(renderer.toJSON()).toBeNull();
    await act(async () => renderer.unmount());
  });
});
