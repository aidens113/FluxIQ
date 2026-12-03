// The binding's own use of the run views (G18): every call reads back first what
// a restarted host left of its run, answers once what it showed is kept, says on
// its diagnostic when that could not be, and lets a build's state go when Core
// ends it.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { AutomationStudioProjectPaths } from "../../../automation-service/service/paths/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { automationStudioDomainBuildState, AutomationStudioDomainBuildStateRefusal, AutomationStudioDomainBuildStateStore, type AutomationStudioDomainBuildState } from "../../../../runtime/flow-authoring/domain-build-state/index.ts";
import { automationStudioLlmWithinRun, runWithAutomationStudioEvidenceBuildScope, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { coveredKioskContext, coveredScreen } from "./covered-kiosk.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const BUILD = { ...SCOPE, buildId: "build.kiosk" };
const KEY = "environment.run-views";
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

function hostStorage(): AutomationStudioDomainBuildState {
  const domainBuildState = new AutomationStudioDomainBuildStateStore(() => new AutomationStudioProjectPaths(undefined));
  return automationStudioDomainBuildState({ domains: { maybeGet: (id: string) => (id === "kiosk" ? {} : undefined) }, programs: { automationStudio: { domainBuildState } } }, "kiosk");
}

/** A host over `storage`, its client showing `view`; each call is made inside the build, as Core's registry makes it. */
function host(storage: AutomationStudioDomainBuildState, view = coveredScreen()) {
  const context = coveredKioskContext(storage);
  context.client.sendView(view);
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, callId = "call.1", build = BUILD) =>
    (await runWithAutomationStudioEvidenceBuildScope(build, () => runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: permitted }))) as AutomationStudioLlmEvidenceToolExecutionResult;
  return {
    context,
    runtime,
    call,
    open: (build = BUILD) => call("core.show_more", {}, "initial.core.show_more", build),
    tap: (target: string, build = BUILD) => call("core.run_node", { node: "kiosk.tap", parameters: { target }, consequences: [] }, "call.tap", build)
  };
}

const viewOf = (result: AutomationStudioLlmEvidenceToolExecutionResult): string => String((result.evidence as JsonObject).view);
const idOf = (text: string, words: string): string => /\[(n[a-z2-7]+)\]/u.exec(text.split("\n").find((line) => line.includes(words)) ?? "")![1]!;
/** Starts a run no end of it is reached in: what a host that stops mid-run leaves. */
const midRun = <T>(work: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  void automationStudioLlmWithinRun(async () => {
    work().then(resolve, reject);
    await new Promise(() => {});
  });
});

describe("a restarted host, through the binding", () => {
  it("runs a call naming an id shown before the restart as its first call, on the same node", async () => {
    const storage = hostStorage();
    const pay = await midRun(async () => idOf(viewOf(await host(storage).open()), '"Pay"'));
    const after = host(storage, coveredScreen({ generation: "2" }));
    const done = await midRun(() => after.tap(pay));
    expect(done.resultCode).toBe("kiosk.tap.done");
    expect(after.context.client.commands).toMatchObject([{ parameters: { target: "ref-pay-2" } }]);
  });

  it("keeps what a node said of another across the restart, so a cover that went since still refuses the call", async () => {
    const storage = hostStorage();
    const pay = await midRun(async () => idOf(viewOf(await host(storage).open()), '"Pay"'));
    const after = host(storage, coveredScreen({ generation: "2", covered: false }));
    expect((await midRun(() => after.tap(pay))).resultCode).toBe("environment.node.changed");
    expect(after.context.client.commands).toEqual([]);
  });

  it("stores no ref, its own or another node's", async () => {
    const storage = hostStorage();
    await midRun(async () => {
      const before = host(storage);
      await before.open();
      await before.open();
    });
    const copy = JSON.stringify(await storage.get(BUILD, KEY));
    expect(copy).toContain("covered-by");
    expect(copy).not.toContain("ref-");
  });

  it("resolves a range's id shown before the restart", async () => {
    const storage = hostStorage();
    const ticket = await midRun(async () => {
      const before = host(storage, coveredScreen({ tickets: 4_000 }));
      const opened = viewOf(await before.open());
      const run = /\[(run-n[a-z2-7]+)\]/u.exec(opened)![1]!;
      const more = await before.call("core.show_more", { run, startIndex: 3_000, endIndexExclusive: 3_002 });
      return idOf(String((more.evidence as JsonObject).more), '"Ticket number 3000"');
    });
    const after = host(storage, coveredScreen({ generation: "2", tickets: 4_000 }));
    const outcome = await midRun(() => runWithAutomationStudioEvidenceBuildScope(BUILD, async () => {
      await after.context.views.restore(SCOPE);
      const view = after.context.store.latest(after.context.client.sessions()[0]!.sessionId)!;
      return after.context.views.resolve(SCOPE, view, ticket, "tap");
    }));
    expect(outcome).toMatchObject({ ok: true, node: { ref: "ref-ticket-3000-2" } });
  });
});

describe("what a call answers with, over a store", () => {
  it("is answered only once the run's copy is kept", async () => {
    const storage = hostStorage();
    await midRun(() => host(storage).open());
    expect(await storage.get(BUILD, KEY)).toBeDefined();
  });

  it("says on its diagnostic, and not in what the model reads, why a copy could not be kept, once", async () => {
    const storage = hostStorage();
    let failing = true;
    const flaky: AutomationStudioDomainBuildState = { ...storage, put: (scope, key, value) => (failing ? Promise.reject(Object.assign(new Error("no room for the value"), { code: "storage.full" })) : storage.put(scope, key, value)) };
    await midRun(async () => {
      const kiosk = host(flaky);
      const opened = await kiosk.open();
      expect(opened.diagnostic).toEqual({ runViewsUnsaved: ["storage.full"] });
      expect(JSON.stringify(opened.evidence)).not.toContain("storage");
      failing = false;
      expect((await kiosk.open()).diagnostic).toBeUndefined();
    });
  });

  it("takes a copy Core refuses to read as none and says so; a store that fails to read fails the call", async () => {
    const storage = hostStorage();
    const refusing: AutomationStudioDomainBuildState = { ...storage, get: () => Promise.reject(new AutomationStudioDomainBuildStateRefusal("domain_build_state.value_invalid", "value")) };
    const opened = await midRun(() => host(refusing).open());
    expect(viewOf(opened)).toContain('"Pay"');
    expect(opened.diagnostic).toEqual({ runViewsUnsaved: ["domain_build_state.value_invalid"] });
    const down: AutomationStudioDomainBuildState = { ...storage, get: () => Promise.reject(new Error("the store is down")) };
    await expect(midRun(() => host(down).open())).rejects.toThrow("the store is down");
  });
});

describe("a build's end, through the binding", () => {
  it("lets the run go from this process", async () => {
    const storage = hostStorage();
    await midRun(async () => {
      const kiosk = host(storage);
      const pay = idOf(viewOf(await kiosk.open()), '"Pay"');
      await storage.drop(BUILD, KEY);
      await kiosk.runtime.buildEnded!(BUILD);
      // The node is there and has the same id, which nothing has shown since the run went.
      expect((await kiosk.tap(pay)).resultCode).toBe("environment.node.not_shown");
    });
  });

  it("keeps a run another build of its Flow still goes on with", async () => {
    const storage = hostStorage();
    await midRun(async () => {
      const other = { ...SCOPE, buildId: "build.other" };
      const kiosk = host(storage);
      const pay = idOf(viewOf(await kiosk.open()), '"Pay"');
      await kiosk.open(other);
      await kiosk.runtime.buildEnded!(BUILD);
      expect((await kiosk.tap(pay, other)).resultCode).toBe("kiosk.tap.done");
    });
  });
});
