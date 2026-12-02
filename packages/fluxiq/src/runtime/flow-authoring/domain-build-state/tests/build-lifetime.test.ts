// One build's life as the engine runs it (t1125): its values are kept from
// `startBuild` until `endBuild`, and then the bound domain is told the build
// ended (`buildEnded`), however the build ended, so the domain lets go of what
// it held for that build in its own process.

import { describe, expect, it } from "vitest";
import { automationStudioLlmEvidenceRuntimeBindingChecked } from "../../../llm/domain-instructions/index.ts";
import type { AutomationStudioDomainBuildEndedPort } from "../build-ended.ts";
import { runAutomationStudioDomainBuild } from "../build-lifetime.ts";
import type { AutomationStudioDomainBuildStateBuild } from "../types.ts";

const build = { projectId: "project.1", flowId: "flow.1", buildId: "build.1" };

/** A store and a domain that write every step of the build's life into one list, in order. */
function recorded(options: { endFails?: boolean } = {}) {
  const steps: string[] = [];
  const ended: AutomationStudioDomainBuildStateBuild[] = [];
  const store = {
    async startBuild(started: AutomationStudioDomainBuildStateBuild) { steps.push(`start ${started.buildId}`); },
    async endBuild(finished: AutomationStudioDomainBuildStateBuild) {
      steps.push(`end ${finished.buildId}`);
      if (options.endFails) throw Object.assign(new Error("disk gone"), { code: "EIO" });
    }
  };
  const domain: AutomationStudioDomainBuildEndedPort & { domainId: string } = {
    domainId: "warehouse",
    buildEnded(finished) {
      steps.push(`ended ${finished.buildId}`);
      ended.push(finished);
    }
  };
  return { steps, ended, store, domain };
}

describe("one build's life", () => {
  it("tells the domain once, after its values are gone, when the build finishes", async () => {
    const { steps, ended, store, domain } = recorded();
    const answer = await runAutomationStudioDomainBuild({ store, domain, build }, async () => {
      steps.push("body");
      return "flow";
    });
    expect(answer).toBe("flow");
    expect(steps).toEqual(["start build.1", "body", "end build.1", "ended build.1"]);
    expect(ended).toEqual([build]);
  });

  it("tells the domain once when the build ends in a failed answer", async () => {
    const { steps, ended, store, domain } = recorded();
    const answer = await runAutomationStudioDomainBuild({ store, domain, build }, async () => ({ ok: false as const, code: "flow_bootstrap.failed" }));
    expect(answer).toEqual({ ok: false, code: "flow_bootstrap.failed" });
    expect(steps).toEqual(["start build.1", "end build.1", "ended build.1"]);
    expect(ended).toHaveLength(1);
  });

  it("tells the domain once when the build throws, and the build's own error is what the caller gets", async () => {
    const { steps, ended, store, domain } = recorded();
    const thrown = new Error("provider gone");
    await expect(runAutomationStudioDomainBuild({ store, domain, build }, async () => { throw thrown; })).rejects.toBe(thrown);
    expect(steps).toEqual(["start build.1", "end build.1", "ended build.1"]);
    expect(ended).toHaveLength(1);
  });

  it("still tells the domain when the store fails to drop the build's values, and the store's failure is not hidden", async () => {
    const { steps, ended, store, domain } = recorded({ endFails: true });
    await expect(runAutomationStudioDomainBuild({ store, domain, build }, async () => "flow")).rejects.toMatchObject({ code: "EIO" });
    expect(steps).toEqual(["start build.1", "end build.1", "ended build.1"]);
    expect(ended).toHaveLength(1);
  });

  it("hands the domain its own copy of the build, which it cannot change for anyone else", async () => {
    const { ended, store, domain } = recorded();
    const given = { ...build };
    await runAutomationStudioDomainBuild({ store, domain, build: given }, async () => undefined);
    expect(ended[0]).not.toBe(given);
    expect(Object.isFrozen(ended[0])).toBe(true);
  });

  it("works for a domain bound without the hook, and with no domain bound at all", async () => {
    for (const domain of [{ domainId: "ledger" }, { domainId: "ledger", buildEnded: "not a function" }, undefined]) {
      const { steps, store } = recorded();
      expect(await runAutomationStudioDomainBuild({ store, domain, build }, async () => 7)).toBe(7);
      expect(steps).toEqual(["start build.1", "end build.1"]);
    }
  });

  it("never starts the build's body, or tells the domain anything, when the build could not be started", async () => {
    const { ended, domain } = recorded();
    const store = { async startBuild() { throw new Error("no root"); }, async endBuild() { throw new Error("never asked"); } };
    let ran = false;
    await expect(runAutomationStudioDomainBuild({ store, domain, build }, async () => { ran = true; })).rejects.toThrow("no root");
    expect(ran).toBe(false);
    expect(ended).toEqual([]);
  });

  it("reaches the hook on an evidence binding as Core holds it once bound, on the binding's own receiver", async () => {
    const seen: unknown[] = [];
    class Runtime {
      readonly domainId = "warehouse";
      readonly tools = [];
      readonly deniedEvidenceKeys = [];
      readonly #ended: string[] = [];
      buildEnded(finished: AutomationStudioDomainBuildStateBuild) {
        this.#ended.push(finished.buildId);
        seen.push(this === runtime, [...this.#ended]);
      }
      executeTool(): never { throw new Error("not called"); }
    }
    const runtime = new Runtime();
    const bound = automationStudioLlmEvidenceRuntimeBindingChecked(runtime);
    const { store } = recorded();
    await runAutomationStudioDomainBuild({ store, domain: bound, build }, async () => undefined);
    expect(seen).toEqual([true, ["build.1"]]);
  });
});
