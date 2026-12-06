// Every environment call runs under Core's one retry rule: waited out on what
// the client reports, tried again on what it says is for now, and never again on
// what waiting cannot change.

import { describe, expect, it, vi } from "vitest";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { VIEW_REFRESH_PROBE_TIMEOUT_MS, refreshEnvironmentUnsettledView } from "../retries/index.ts";
import { busyKiosk, busyScreen, done, idOn, reads, savedOn } from "./busy-kiosk.ts";

const SLOW = 20_000;
const refusedForNow: () => EnvironmentClientOutcome = () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "kiosk.busy", failure: { category: "unexpected_state", code: "kiosk.busy", retryable: true, effect: "unacted", transient: true } } });
const refusedForGood: () => EnvironmentClientOutcome = () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "kiosk.closed", failure: { category: "unexpected_state", code: "kiosk.closed", retryable: false, effect: "unacted" } } });

describe("an environment call's retries", () => {
  it("waits for an unsettled screen to settle and then acts once", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const send = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ settled: false }));
    setTimeout(() => kiosk.client.sendView(busyScreen()), 30);
    const answer = await kiosk.run("kiosk.tap", { target: send });
    expect(answer.resultCode).toBe("kiosk.tap.done");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("waits for a control to offer the action", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ change: { "r-amount": (node) => ({ ...node, actions: ["type"] }) } }));
    setTimeout(() => kiosk.client.sendView(busyScreen()), 30);
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(kiosk.client.commands.map(({ actionType }) => actionType)).toEqual(["kiosk.tap"]);
    expect(answer.resultCode).toBe("kiosk.tap.done");
  }, SLOW);

  it("says the screen never settled, with nothing sent, when it does not", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ settled: false }));
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer).toMatchObject({ resultCode: "environment.view_not_settled", effectApplied: false, failure: { transient: true, effect: "unacted", retryable: true }, evidence: { settled: false, view: expect.stringContaining('"Amount"') } });
    expect(kiosk.client.commands).toEqual([]);
  }, SLOW);

  it("tries again what the client refused for now, live and replayed", async () => {
    const live = busyKiosk();
    live.client.sendView(busyScreen());
    const amount = idOn(await live.open(), '"Amount"');
    live.answers(refusedForNow, () => done());
    expect(await live.run("kiosk.tap", { target: amount })).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });
    expect(live.client.commands).toHaveLength(2);

    const replayed = busyKiosk();
    replayed.client.sendView(busyScreen());
    replayed.answers(refusedForNow, () => done());
    expect(await replayed.replay("kiosk.tap", { target: savedOn(replayed.context, "Amount") })).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(replayed.client.commands).toHaveLength(2);
  }, SLOW);

  it("requests a fresh view from the client when waiting on view_not_settled sees no push (Wave 6 Wikipedia)", async () => {
    const { defineEnvironment, environmentNodeId } = await import("@fluxiq/contracts/environment-nodes");
    const { z } = await import("@fluxiq/sdk");
    const { readClientGatewayActionResult } = await import("../../../../../client-gateway/service/index.ts");
    const { environmentNodeRules } = await import("../../../../../runtime/environment-nodes/index.ts");
    const { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID } = await import("../../../../../runtime/llm/index.ts");
    const { createEnvironmentDispatcher } = await import("../../../dispatch/index.ts");
    const { environmentNames } = await import("../../../names/index.ts");
    const { fakeKioskClient } = await import("../../../tests/fake-client.ts");
    const { EnvironmentRunViews, environmentEvidenceRuntime, environmentSystemInstructions } = await import("../../index.ts");
    const { EnvironmentViewStore } = await import("../../../views/index.ts");

    const env = defineEnvironment({
      id: "wiki",
      title: "Wiki",
      runtime: "kiosk",
      attributes: { role: { weight: 10, showToModel: true }, text: { weight: 20, showToModel: true, modelFormat: "quoted" } },
      identity: { idFrom: ["role", "text"] },
      actions: {
        tap: { description: "Tap control.", params: z.object({ target: environmentNodeId() }) },
        wait_for_text: { description: "Wait for text.", params: z.object({ text: z.string().min(1), timeoutMs: z.number().int().positive().optional() }) }
      },
      guidance: { instructions: "Use the box." }
    });
    const settledView = { settled: true, nodes: [{ ref: "r-btn", attributes: { role: "button", text: "Search" }, actions: ["tap"] }] };
    const afterTapView = { settled: true, nodes: [{ ref: "r-done", attributes: { role: "note", text: "Results ready" } }] };
    const unsettledView = { settled: false, nodes: settledView.nodes };
    const client = fakeKioskClient("wiki");
    const commands: Array<{ actionType: string; parameters?: Record<string, unknown> | undefined }> = [];
    client.execute = async (_sessionId, command) => {
      commands.push({ actionType: command.actionType, parameters: command.parameters });
      return {
        status: "answered",
        result: readClientGatewayActionResult({
          commandId: "cmd",
          status: command.actionType === "wiki.wait_for_text" ? "failed" : "succeeded",
          payload: { view: command.actionType === "wiki.wait_for_text" ? settledView : afterTapView }
        }).result
      };
    };
    const names = environmentNames(env);
    const rules = environmentNodeRules(env);
    const store = new EnvironmentViewStore(env, names, client);
    store.listen();
    const views = new EnvironmentRunViews(rules);
    const runtime = environmentEvidenceRuntime(
      { environment: env, names, rules, store, port: client, views, dispatch: createEnvironmentDispatcher({ environment: env, rules, names, store, port: client }) },
      environmentSystemInstructions(env)
    );
    client.sendView(unsettledView);
    const rendered = views.present({ projectId: "p.wiki", flowId: "f.wiki" }, unsettledView).text;
    const targetId = /\[(n[a-z0-9]+)\].*"Search"/u.exec(rendered)?.[1];
    expect(targetId).toBeDefined();
    const out = await runtime.executeTool({
      projectId: "p.wiki",
      flowId: "f.wiki",
      callId: "call.tap.1",
      toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
      value: { node: "wiki.tap", parameters: { target: targetId! }, consequences: [] },
      permission: async () => ({ permitted: true }),
      admitAct: async () => ({ admitted: true })
    }) as { resultCode: string; effectApplied?: boolean };
    expect(out.resultCode).toBe("wiki.tap.done");
    expect(out.effectApplied).toBe(true);
    expect(commands.map((entry) => entry.actionType)).toEqual(["wiki.wait_for_text", "wiki.tap"]);
    expect(commands[0]!.parameters).toEqual({ text: ".", timeoutMs: 1 });
  }, SLOW);

  it("asks a lasting act's permission once and makes it again only where the client says nothing was done", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(refusedForNow, () => done());
    expect(await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 })).toMatchObject({ resultCode: "kiosk.pay.done" });
    expect(kiosk.client.commands).toHaveLength(2);
    expect(kiosk.asked).toEqual([["move_money"]]);
  }, SLOW);

  it("does not repeat a refusal that cannot change, nor a target that changed", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(refusedForGood);
    const before = Date.now();
    expect(await kiosk.run("kiosk.tap", { target: amount })).toMatchObject({ resultCode: "kiosk.tap.failed", evidence: { code: "kiosk.closed" } });
    expect(kiosk.client.commands).toHaveLength(1);
    kiosk.client.sendView(busyScreen({ change: { "r-amount": reads({ value: "99.00" }) } }));
    expect((await kiosk.run("kiosk.tap", { target: amount })).resultCode).toBe("environment.node.changed");
    expect((await kiosk.run("kiosk.tap", { target: "n-nothing" })).resultCode).toBe("environment.node.unknown");
    expect(kiosk.client.commands).toHaveLength(1);
    expect(Date.now() - before).toBeLessThan(250);
  }, SLOW);

  it("finds a replayed step's target once it is there", async () => {
    const kiosk = busyKiosk();
    const without = { "r-amount": () => undefined };
    kiosk.client.sendView(busyScreen({ change: without }));
    setTimeout(() => kiosk.client.sendView(busyScreen()), 30);
    expect((await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Amount") })).resultCode).toBe("core.replay.replayed");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("fires refreshEnvironmentUnsettledView at most once per call with a bounded timeout and stops early if store settles (Wave 7 Wikipedia)", async () => {
    const { defineEnvironment, environmentNodeId } = await import("@fluxiq/contracts/environment-nodes");
    const { z } = await import("@fluxiq/sdk");
    const { environmentNodeRules } = await import("../../../../../runtime/environment-nodes/index.ts");
    const { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID } = await import("../../../../../runtime/llm/index.ts");
    const { createEnvironmentDispatcher } = await import("../../../dispatch/index.ts");
    const { environmentNames } = await import("../../../names/index.ts");
    const { fakeKioskClient } = await import("../../../tests/fake-client.ts");
    const { EnvironmentRunViews, environmentEvidenceRuntime, environmentSystemInstructions } = await import("../../index.ts");
    const { EnvironmentViewStore } = await import("../../../views/index.ts");

    const env = defineEnvironment({
      id: "wiki",
      title: "Wiki",
      runtime: "kiosk",
      attributes: { role: { weight: 10, showToModel: true }, text: { weight: 20, showToModel: true, modelFormat: "quoted" } },
      identity: { idFrom: ["role", "text"] },
      actions: {
        tap: { description: "Tap control.", params: z.object({ target: environmentNodeId() }) },
        wait_for_text: { description: "Wait for text.", params: z.object({ text: z.string().min(1) }) }
      },
      guidance: { instructions: "Use the box." }
    });
    const unsettledView = { settled: false, nodes: [{ ref: "r-btn", attributes: { role: "button", text: "Search" }, actions: ["tap"] }] };
    const settledView = { settled: true, nodes: unsettledView.nodes };
    const client = fakeKioskClient("wiki");
    const probes: Array<{ actionType: string; timeoutMs?: number | undefined }> = [];
    client.execute = async (_sessionId, command) => {
      probes.push({ actionType: command.actionType, timeoutMs: command.timeoutMs });
      if (command.actionType === "wiki.wait_for_text") {
        // Store settles right after probe dispatches, so refresh resolves immediately without waiting for timeout.
        setTimeout(() => client.sendView(settledView), 20);
        return await new Promise(() => undefined);
      }
      return done();
    };
    const names = environmentNames(env);
    const rules = environmentNodeRules(env);
    const store = new EnvironmentViewStore(env, names, client);
    store.listen();
    const views = new EnvironmentRunViews(rules);
    const runtime = environmentEvidenceRuntime(
      { environment: env, names, rules, store, port: client, views, dispatch: createEnvironmentDispatcher({ environment: env, rules, names, store, port: client }) },
      environmentSystemInstructions(env)
    );
    client.sendView(unsettledView);
    const rendered = views.present({ projectId: "p.wiki2", flowId: "f.wiki2" }, unsettledView).text;
    const targetId = /\[(n[a-z0-9]+)\].*"Search"/u.exec(rendered)?.[1];
    expect(targetId).toBeDefined();
    const startedAt = Date.now();
    const out = await runtime.executeTool({
      projectId: "p.wiki2",
      flowId: "f.wiki2",
      callId: "call.tap.once",
      toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
      value: { node: "wiki.tap", parameters: { target: targetId! }, consequences: [] },
      permission: async () => ({ permitted: true }),
      admitAct: async () => ({ admitted: true })
    }) as { resultCode: string; effectApplied?: boolean };
    expect(out.resultCode).toBe("wiki.tap.done");
    expect(out.effectApplied).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(probes.filter((p) => p.actionType === "wiki.wait_for_text")).toHaveLength(1);
    expect(probes[0]!.timeoutMs).toBe(VIEW_REFRESH_PROBE_TIMEOUT_MS);
  }, SLOW);

  it("waits cleanly for a 4.8s large-document probe without queuing overlapping probes", async () => {
    const { defineEnvironment, environmentNodeId } = await import("@fluxiq/contracts/environment-nodes");
    const { z } = await import("@fluxiq/sdk");
    const { environmentNodeRules } = await import("../../../../../runtime/environment-nodes/index.ts");
    const { createEnvironmentDispatcher } = await import("../../../dispatch/index.ts");
    const { environmentNames } = await import("../../../names/index.ts");
    const { fakeKioskClient } = await import("../../../tests/fake-client.ts");
    const { EnvironmentRunViews } = await import("../../index.ts");
    const { EnvironmentViewStore } = await import("../../../views/index.ts");

    const env = defineEnvironment({
      id: "docview",
      title: "DocView",
      runtime: "kiosk",
      attributes: { role: { weight: 10, showToModel: true }, text: { weight: 20, showToModel: true, modelFormat: "quoted" } },
      identity: { idFrom: ["role", "text"] },
      actions: {
        tap: { description: "Tap control.", params: z.object({ target: environmentNodeId() }) },
        wait_for_text: { description: "Wait for text.", params: z.object({ text: z.string().min(1) }) }
      },
      guidance: { instructions: "Read document." }
    });
    const unsettledView = { settled: false, nodes: [{ ref: "r-btn", attributes: { role: "button", text: "Read" }, actions: ["tap"] }] };
    const settledView = { settled: true, nodes: unsettledView.nodes };
    const client = fakeKioskClient("docview");
    let resolveProbe!: (outcome: EnvironmentClientOutcome) => void;
    const dispatched: Array<{ actionType: string; timeoutMs?: number | undefined }> = [];
    client.execute = (_sessionId, command) => {
      dispatched.push({ actionType: command.actionType, timeoutMs: command.timeoutMs });
      return new Promise<EnvironmentClientOutcome>((resolve) => {
        resolveProbe = resolve;
      });
    };
    const names = environmentNames(env);
    const rules = environmentNodeRules(env);
    const store = new EnvironmentViewStore(env, names, client);
    store.listen();
    const views = new EnvironmentRunViews(rules);
    const context = {
      environment: env,
      names,
      rules,
      store,
      port: client,
      views,
      dispatch: createEnvironmentDispatcher({ environment: env, rules, names, store, port: client })
    };

    client.sendView(unsettledView);
    const sessionId = client.sessions()[0]!.sessionId;

    vi.useFakeTimers();
    try {
      const seenA: unknown[] = [];
      const seenB: unknown[] = [];
      const abortA = new AbortController();

      // Start first probe; abort caller A early while capture (~4.8s) is still in flight; caller B arrives before completion.
      const waitA = refreshEnvironmentUnsettledView(context, sessionId, seenA, abortA.signal);
      await vi.advanceTimersByTimeAsync(1_000);
      abortA.abort();
      await waitA;

      const waitB = refreshEnvironmentUnsettledView(context, sessionId, seenB);
      // Advance past the old 3,250 ms abort cutoff up to 4,800 ms without aborting the capture probe.
      await vi.advanceTimersByTimeAsync(3_800);
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]!.timeoutMs).toBe(VIEW_REFRESH_PROBE_TIMEOUT_MS);

      resolveProbe({ status: "answered", result: { commandId: "cmd.probe.1", status: "succeeded", payload: { view: settledView } } });
      await waitB;

      expect(store.latest(sessionId)?.settled).toBe(true);
      expect(seenB.length).toBeGreaterThan(0);

      // Once the active probe finishes and the view becomes unsettled again, a new probe can be sent cleanly.
      client.sendView(unsettledView);
      const seenC: unknown[] = [];
      const waitC = refreshEnvironmentUnsettledView(context, sessionId, seenC);
      expect(dispatched).toHaveLength(2);
      resolveProbe({ status: "answered", result: { commandId: "cmd.probe.2", status: "succeeded", payload: { view: settledView } } });
      await waitC;
      expect(store.latest(sessionId)?.settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
