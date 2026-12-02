// The call's runtime (t1114 I-3), on the slots alone: what a read answers outside a call, inside a call
// that selected a view, inside a call that selected none, and across calls running at once.
import { describe, expect, it } from "vitest";
import type { IoRegistry } from "../../../../../io/index.ts";
import type { AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";
import type { AutomationStudioHostRuntimeBoundary } from "../../../../../runtime/native-nodes/index.ts";
import type { AutomationStudioAnswerFirstCallerOptions } from "../../flow-bootstrap-commands/index.ts";
import { fakeLibrary, fakeLibraryBinding, fakeLibraryNodes } from "../../answer-first/tests/fake-library.ts";
import { AutomationStudioServiceRuntimeSlots } from "../index.ts";

const host = (name: string) => ({ name }) as unknown as AutomationStudioHostRuntimeBoundary;
const registry = (name: string) => ({ name }) as unknown as IoRegistry;
const bindingOf = (version: string) => ({ ...fakeLibraryBinding(fakeLibrary()), systemInstructions: { version, text: `The ${version} library.` } });

function bound() {
  const slots = new AutomationStudioServiceRuntimeSlots();
  const own = { evidence: bindingOf("bound-1"), host: host("bound host"), nodes: fakeLibraryNodes(), io: { io: registry("process io"), domainId: "bound-domain" } };
  slots.evidence = own.evidence;
  slots.host = own.host;
  slots.nodes = own.nodes;
  slots.io = own.io;
  return { slots, own };
}

function viewOf(over: Partial<AutomationStudioRuntimeView> = {}): AutomationStudioRuntimeView {
  return Object.freeze({ runtime: "library-two", domainId: "library", evidence: bindingOf("view-1"), nodes: fakeLibraryNodes(), ...over });
}

const reads = (slots: AutomationStudioServiceRuntimeSlots) => ({ evidence: slots.evidence, host: slots.host, nodes: slots.nodes, io: slots.io, domainId: slots.domainId });

describe("the service's runtime slots", () => {
  it("outside a call, answer what was bound, and the domain is the bound IO's, undefined with none bound", () => {
    const unbound = new AutomationStudioServiceRuntimeSlots();
    expect(reads(unbound)).toEqual({ evidence: undefined, host: undefined, nodes: undefined, io: undefined, domainId: undefined });
    const { slots, own } = bound();
    expect(reads(slots)).toEqual({ ...own, domainId: "bound-domain" });
    expect(slots.nodes).toBe(own.nodes);
  });

  it("inside a call that selects a view, answer the view's evidence, host, nodes and domain, never the bound ones", () => {
    const { slots, own } = bound();
    const view = viewOf({ host: host("view host") });
    const seen = slots.within({ runtime: view, taskKey: "k" }, () => reads(slots));
    expect(seen.nodes).toBe(view.nodes);
    expect(seen.host).toBe(view.host);
    expect(seen.domainId).toBe("library");
    expect(seen.evidence?.domainId).toBe("library");
    expect(seen.evidence?.systemInstructions).toEqual({ version: "view-1", text: "The view-1 library." });
    expect(seen.evidence?.tools).toEqual(view.evidence!.tools);
    expect(seen.nodes).not.toBe(own.nodes);
    // The view brings no IO of its own: the process's one registry is used under the view's domain.
    expect(seen.io).toEqual({ io: own.io.io, domainId: "library" });
    // Outside the call, the bound slots again.
    expect(reads(slots)).toEqual({ ...own, domainId: "bound-domain" });
  });

  it("answer the view's absent slot as absent, not the bound one", () => {
    const { slots } = bound();
    const seen = slots.within({ runtime: viewOf({ evidence: undefined, nodes: undefined }) }, () => reads(slots));
    expect(seen).toMatchObject({ evidence: undefined, host: undefined, nodes: undefined, domainId: "library" });
    const unbound = new AutomationStudioServiceRuntimeSlots();
    expect(unbound.within({ runtime: viewOf() }, () => unbound.io)).toBeUndefined();
  });

  it("use the view's own IO when it brings one", () => {
    const { slots } = bound();
    const io = { io: registry("view io"), domainId: "library" };
    expect(slots.within({ runtime: viewOf({ io }) }, () => slots.io)).toEqual(io);
  });

  it("hand the body the options without the runtime, and options with none as the very object given", () => {
    const { slots } = bound();
    const given: AutomationStudioAnswerFirstCallerOptions = { taskKey: "k", budgetUsd: 2 };
    expect(slots.within(given, (options) => options)).toBe(given);
    expect(slots.within(undefined, (options) => options)).toBeUndefined();
    expect(slots.within({ runtime: viewOf(), taskKey: "k" }, (options) => options)).toEqual({ taskKey: "k" });
    const named = slots.within({ runtime: undefined, taskKey: "k" }, (options) => ({ options, domainId: slots.domainId }));
    expect(named).toEqual({ options: { taskKey: "k" }, domainId: "bound-domain" });
    expect(Object.hasOwn(named.options!, "runtime")).toBe(false);
  });

  it("keep a call's view across awaits, inside a call that selects none, and apart from a call running beside it", async () => {
    const { slots } = bound();
    const one = viewOf({ runtime: "library-one", domainId: "library-one", evidence: undefined, nodes: undefined });
    const two = viewOf({ runtime: "library-two", domainId: "library-two", evidence: undefined, nodes: undefined });
    const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const call = (view: AutomationStudioRuntimeView, ms: number) => slots.within({ runtime: view }, async () => {
      const before = slots.domainId;
      await later(ms);
      const inner: AutomationStudioAnswerFirstCallerOptions = { taskKey: "inner" };
      const nested = await slots.within(inner, async () => {
        await later(1);
        return slots.domainId;
      });
      return [before, slots.domainId, nested];
    });
    const [first, second] = await Promise.all([call(one, 15), call(two, 5)]);
    expect(first).toEqual(["library-one", "library-one", "library-one"]);
    expect(second).toEqual(["library-two", "library-two", "library-two"]);
    expect(slots.domainId).toBe("bound-domain");
  });

  it("bind the service when a slot is bound inside a call, and the call still reads its view", () => {
    const { slots } = bound();
    const view = viewOf({ host: host("view host") });
    const rebound = host("rebound host");
    const inside = slots.within({ runtime: view }, () => {
      slots.host = rebound;
      return slots.host;
    });
    expect(inside).toBe(view.host);
    expect(slots.host).toBe(rebound);
  });

  it("hold a view's evidence to the bind check, once per binding", () => {
    const { slots } = bound();
    const view = viewOf();
    const first = slots.within({ runtime: view }, () => slots.evidence);
    const second = slots.within({ runtime: view }, () => slots.evidence);
    expect(second).toBe(first);
    const bad = viewOf({ evidence: { ...bindingOf("view-1"), systemInstructions: { version: "Not A Version!", text: "x" } } });
    expect(() => slots.within({ runtime: bad }, () => slots.evidence)).toThrow(/system instructions: version must match/u);
  });
});
