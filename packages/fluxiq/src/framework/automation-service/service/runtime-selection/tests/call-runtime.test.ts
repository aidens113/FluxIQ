// @fluxiq-test-group real-sql
// The call's runtime (t1114 I-3) through the real service: an answer-first attempt driven from code with a
// selected runtime view runs on that view's evidence binding, native nodes and domain, and the service's
// bound slots are never read; the same attempt without one runs on the bound slots, as it always has. The
// lending library's stub target and scripted model (`../../answer-first/tests/fake-library.ts`).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";
import { IoRegistry } from "../../../../../io/index.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../../../runtime/native-nodes/index.ts";
import type { AutomationStudioAnswerFirstCallerOptions } from "../../flow-bootstrap-commands/index.ts";
import { drivenBy } from "../../answer-first/attempt/tests/caller-driven.ts";
import { complete, fakeLibrary, fakeLibraryBinding, fakeLibraryNodes, READ_LOANS, runNode, scriptedAttempt, type FakeLibrary } from "../../answer-first/tests/fake-library.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const LIST = "List every loan on my library account.";
const threeLoans: NonNullable<AutomationStudioAnswerFirstCallerOptions["check"]> = (summary) => summary.rows?.totalRows === 3 || "expected the three loans";
const instructed = (library: FakeLibrary, version: string) => ({ ...fakeLibraryBinding(library), systemInstructions: { version, text: `You are working in the ${version} library.` } });
const reads = (library: FakeLibrary) => library.calls.filter((call) => call.value.node === READ_LOANS).length;
/** The domain instructions each model call was told, by their own version (the attempt prefixes its own, `answer-first.N+`). */
const told = (requests: readonly { domainInstructions?: { version: string } | undefined }[]) => requests.map((request) => request.domainInstructions?.version.split("+").at(-1));

function attempted(options: { bound: FakeLibrary; caller: AutomationStudioAnswerFirstCallerOptions; boundNodes: AutomationStudioNativeNodeRuntime; boundIoDomain?: string }) {
  return scriptedAttempt({
    library: options.bound, instruction: LIST, taskProcessing: { process: {} },
    over: { llmEvidenceRuntime: instructed(options.bound, "bound-1") },
    script: [runNode("read", READ_LOANS, {}, [], { add: true }), complete("Listed.")],
    before: (service) => {
      service.bindNativeNodeRuntime(options.boundNodes);
      // As the framework binds its one IO registry (`framework/index.ts`), here under a domain the selected view is not.
      if (options.boundIoDomain !== undefined) service.bindIoRuntime(new IoRegistry(), options.boundIoDomain);
      drivenBy(service, () => options.caller);
    }
  }, cleanups);
}

describe("a call that selects a runtime", () => {
  it("runs on the view's evidence, nodes and domain, and never reads the service's bound slots", async () => {
    const decoy = fakeLibrary(["Decoy atlas"]);
    const selected = fakeLibrary();
    // Bound: an empty node runtime and the decoy's binding, so a build that read either could not reach the three loans.
    const boundNodes = new AutomationStudioNativeNodeRuntime({ permissions: [], runtimeCapabilities: [] });
    const boundHooks = vi.spyOn(boundNodes, "getTargetHooks");
    const boundDefinitions = vi.spyOn(boundNodes, "listDefinitions");
    const viewNodes = fakeLibraryNodes();
    const viewHooks = vi.spyOn(viewNodes, "getTargetHooks");
    const view: AutomationStudioRuntimeView = Object.freeze({ runtime: "library-two", domainId: "library", evidence: instructed(selected, "view-1"), nodes: viewNodes });

    const attempt = await attempted({ bound: decoy, boundNodes, boundIoDomain: "decoy", caller: { runtime: view, check: threeLoans } });

    if (attempt.answered.status !== "answered") throw new Error(`expected an answer, got ${JSON.stringify(attempt.answered)}`);
    expect(attempt.answered.attempt.status).toBe("achieved");
    expect(attempt.answered.confirmedBy).toBe("check");
    expect(reads(selected)).toBeGreaterThan(0);
    expect(decoy.calls).toEqual([]);
    expect(boundHooks).not.toHaveBeenCalled();
    expect(boundDefinitions).not.toHaveBeenCalled();
    // The domain readings and every other hook read name the view's domain, not the bound IO's.
    expect(viewHooks).toHaveBeenCalledWith("library");
    expect(viewHooks.mock.calls.every(([domainId]) => domainId === "library")).toBe(true);
    // Every model call made for the call is told the view's domain instructions, not the bound ones.
    expect(attempt.requests.length).toBeGreaterThan(0);
    expect(told(attempt.requests)).toEqual(attempt.requests.map(() => "view-1"));
  });
});

describe("a call that selects none", () => {
  it("runs on the bound slots, with the domain readings it always had", async () => {
    const library = fakeLibrary();
    const boundNodes = fakeLibraryNodes();
    const boundHooks = vi.spyOn(boundNodes, "getTargetHooks");

    const attempt = await attempted({ bound: library, boundNodes, caller: { check: threeLoans } });

    if (attempt.answered.status !== "answered") throw new Error(`expected an answer, got ${JSON.stringify(attempt.answered)}`);
    expect(attempt.answered.attempt.status).toBe("achieved");
    expect(reads(library)).toBeGreaterThan(0);
    // No IO is bound, so the build's domain readings ask for no domain, exactly as before.
    expect(boundHooks).toHaveBeenCalledWith(undefined);
    expect(told(attempt.requests)).toEqual(attempt.requests.map(() => "bound-1"));
  });
});
