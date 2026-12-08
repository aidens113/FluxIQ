// The person-needed handler chain as a parking-port decorator (I4): a person-only check offered to
// handlers while the person is asked, a permission question only ever relayed, and a port with no
// handler exactly the port it wraps.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResolvedSetting } from "@fluxiq/contracts/settings";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioAsk } from "../../../interaction/index.ts";
import {
  AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION,
  automationStudioPersonHoldAskDraft,
  automationStudioPersonNeededAsk,
  automationStudioPersonNeededAskDraft,
  type AutomationStudioAskAnswer,
  type AutomationStudioParkingPort
} from "../../../parking/index.ts";
import { automationStudioNeedHandlerRegistry } from "../../registry/index.ts";
import type { AutomationStudioNeedHandler, AutomationStudioNeedHandlerFactory, AutomationStudioNeedOutcome } from "../../types.ts";
import { automationStudioNeedHandlerPort, type AutomationStudioNeedHandlerPortOptions } from "../index.ts";

const CHECK: AutomationStudioAsk = automationStudioPersonNeededAsk({ ...automationStudioPersonNeededAskDraft({}), askId: "check.1" }, { stage: "execution", nodeId: "open" });
const PERMISSION: AutomationStudioAsk = {
  askId: "permission.1",
  kind: "permission",
  parks: true,
  timeoutMs: 120_000,
  onTimeout: "deny",
  options: null,
  routes: null,
  consequences: ["send_or_publish"],
  missing: ["send_or_publish"],
  control: { name: "Post", kind: "button" },
  status: "pending",
  text: "May FluxIQ post the reply?",
  raisedBy: { stage: "authoring" }
};
const PERSON_DONE: AutomationStudioAskAnswer = { askId: CHECK.askId, answeredAt: 9, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, actorId: "user.person" };

/** A thread holding one answer per ask, waking every wait when it is answered; a cancelled wait hands back what landed first. */
function thread() {
  const stored = new Map<string, AutomationStudioAskAnswer>();
  const wakers = new Map<string, Set<() => void>>();
  const answer = (value: AutomationStudioAskAnswer): void => {
    if (stored.has(value.askId)) throw new Error("ask.already_answered");
    stored.set(value.askId, value);
    for (const wake of [...(wakers.get(value.askId) ?? [])]) wake();
  };
  const inner = {
    open: vi.fn(async (_ask: AutomationStudioAsk): Promise<void> => undefined),
    awaitAnswer: vi.fn((ask: AutomationStudioAsk, wait: { expiresAtMs?: number; signal?: AbortSignal; standing?: number }) =>
      new Promise<AutomationStudioAskAnswer | undefined>((resolve) => {
        const landed = stored.get(ask.askId);
        if (landed) return resolve(landed);
        const set = wakers.get(ask.askId) ?? new Set<() => void>();
        wakers.set(ask.askId, set);
        const done = (): void => {
          set.delete(done);
          wait.signal?.removeEventListener("abort", done);
          resolve(stored.get(ask.askId));
        };
        set.add(done);
        wait.signal?.addEventListener("abort", done, { once: true });
      })
    )
  } satisfies AutomationStudioParkingPort;
  return { inner, answer, settle: vi.fn(async (_ask: AutomationStudioAsk, value: AutomationStudioAskAnswer) => answer(value)) };
}

type Recorded = { fields: JsonObject; summary: string };

function decorated(handlers: Array<{ handler: AutomationStudioNeedHandler; deadlineMs?: number }>, extra: Partial<AutomationStudioNeedHandlerPortOptions> = {}) {
  const threadPort = thread();
  const registry = automationStudioNeedHandlerRegistry();
  for (const { handler, deadlineMs } of handlers) registry.register(handler, { deadlineMs: deadlineMs ?? 60_000 });
  const logs: Recorded[] = [];
  const port = automationStudioNeedHandlerPort(threadPort.inner, {
    registry,
    setting: () => undefined,
    settle: threadPort.settle,
    log: (fields, summary) => logs.push({ fields, summary }),
    ...extra
  });
  return { ...threadPort, port, logs };
}

function handler(id: string, handle: AutomationStudioNeedHandler["handle"], more: Partial<AutomationStudioNeedHandler> = {}): AutomationStudioNeedHandler & { cancel: ReturnType<typeof vi.fn> } {
  return { id, kinds: ["person_check"], cancel: vi.fn(), ...(handle ? { handle } : {}), ...more } as AutomationStudioNeedHandler & { cancel: ReturnType<typeof vi.fn> };
}

const resolves = (): AutomationStudioNeedHandler["handle"] => vi.fn(async () => ({ outcome: "resolved" }) as AutomationStudioNeedOutcome);
const never = new Promise<never>(() => undefined);

async function ask(port: AutomationStudioParkingPort, raised: AutomationStudioAsk, wait: { expiresAtMs?: number; signal?: AbortSignal } = {}): Promise<AutomationStudioAskAnswer | undefined> {
  await port.open(raised);
  return await port.awaitAnswer!(raised, wait);
}

function turns(logs: Recorded[]): unknown {
  expect(logs).toHaveLength(1);
  return (logs[0]!.fields as { handlers: unknown }).handlers;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a person-only check offered to handlers", () => {
  it("is settled by a handler that resolves it, as the person's Continue, in the person's thread", async () => {
    const solver = handler("solver", resolves());
    const { port, inner, settle, logs } = decorated([{ handler: solver }]);
    const answer = await ask(port, CHECK);
    expect(inner.open).toHaveBeenCalledWith(CHECK);
    expect(answer).toMatchObject({ askId: CHECK.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, actorId: "handler:solver" });
    expect(settle).toHaveBeenCalledTimes(1);
    expect(solver.handle).toHaveBeenCalledWith(expect.objectContaining({ needId: CHECK.askId, kind: "person_check", text: CHECK.text, permission: null }), expect.objectContaining({ deadlineAtMs: expect.any(Number) }));
    expect(logs[0]?.fields).toMatchObject({ needKind: "person_check", needId: CHECK.askId, resolvedBy: "handler:solver", status: "answered" });
    expect(turns(logs)).toEqual([{ id: "solver", level: "plugin", outcome: "resolved", reason: null, ms: expect.any(Number) }]);
    expect(JSON.stringify(logs)).not.toContain(CHECK.text);
  });

  it("waits for a hand-off's final, then settles it as the handler's", async () => {
    const outside = handler("outside", vi.fn(async () => ({ outcome: "handed_off", untilMs: Date.now() + 10_000, final: new Promise((resolve) => setTimeout(() => resolve({ outcome: "resolved" }), 20)) }) as AutomationStudioNeedOutcome));
    const { port, logs } = decorated([{ handler: outside }]);
    expect(await ask(port, CHECK)).toMatchObject({ actorId: "handler:outside" });
    expect(logs[0]?.fields).toMatchObject({ resolvedBy: "handler:outside", status: "answered" });
  });

  it("moves on to the next handler when a hand-off is past its own time, telling it why", async () => {
    const late = handler("late", vi.fn(async () => ({ outcome: "handed_off", untilMs: Date.now() + 30, final: never }) as AutomationStudioNeedOutcome));
    const next = handler("next", resolves());
    const { port, logs } = decorated([{ handler: late }, { handler: next }]);
    expect(await ask(port, CHECK)).toMatchObject({ actorId: "handler:next" });
    expect(late.cancel).toHaveBeenCalledWith(CHECK.askId, "deadline");
    expect(turns(logs)).toEqual([
      { id: "late", level: "plugin", outcome: "declined", reason: "deadline", ms: expect.any(Number) },
      { id: "next", level: "plugin", outcome: "resolved", reason: null, ms: expect.any(Number) }
    ]);
  });

  it("moves on when a hand-off outlives the handler's deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const slow = handler("slow", vi.fn(async () => ({ outcome: "handed_off", untilMs: Date.now() + 86_400_000, final: never }) as AutomationStudioNeedOutcome));
    const next = handler("next", resolves());
    const { port, logs } = decorated([{ handler: slow, deadlineMs: 1_000 }, { handler: next }]);
    const pending = ask(port, CHECK);
    await vi.advanceTimersByTimeAsync(999);
    expect(next.handle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(await pending).toMatchObject({ actorId: "handler:next" });
    expect(slow.cancel).toHaveBeenCalledWith(CHECK.askId, "deadline");
    expect(turns(logs)).toMatchObject([{ id: "slow", reason: "deadline" }, { id: "next", outcome: "resolved" }]);
  });

  it("falls through a decline to the next handler", async () => {
    const busy = handler("busy", vi.fn(async () => ({ outcome: "declined", reason: "unavailable" }) as AutomationStudioNeedOutcome));
    const next = handler("next", resolves());
    const { port, logs } = decorated([{ handler: busy }, { handler: next }]);
    expect(await ask(port, CHECK)).toMatchObject({ actorId: "handler:next" });
    expect(turns(logs)).toMatchObject([{ id: "busy", outcome: "declined", reason: "unavailable" }, { id: "next", outcome: "resolved" }]);
  });

  it("treats a throw, or a hand-off whose reply is lost, as a decline and moves on", async () => {
    const broken = handler("broken", vi.fn(async () => { throw new Error("boom"); }));
    const lost = handler("lost", vi.fn(async () => ({ outcome: "handed_off", untilMs: Date.now() + 10_000, final: Promise.reject(new Error("gone")) }) as AutomationStudioNeedOutcome));
    const next = handler("next", resolves());
    const { port, logs } = decorated([{ handler: broken }, { handler: lost }, { handler: next }]);
    expect(await ask(port, CHECK)).toMatchObject({ actorId: "handler:next" });
    expect(turns(logs)).toMatchObject([{ id: "broken", reason: "error" }, { id: "lost", reason: "lost_reply" }, { id: "next", outcome: "resolved" }]);
  });

  it("lets the person's answer win at any moment: the handler is told, and no later handler is offered the need", async () => {
    const holding = handler("holding", vi.fn(async () => ({ outcome: "handed_off", untilMs: Date.now() + 10_000, final: never }) as AutomationStudioNeedOutcome));
    const next = handler("next", resolves());
    const { port, answer, logs } = decorated([{ handler: holding }, { handler: next }]);
    const pending = ask(port, CHECK);
    setTimeout(() => answer(PERSON_DONE), 20);
    expect(await pending).toEqual(PERSON_DONE);
    expect(holding.cancel).toHaveBeenCalledWith(CHECK.askId, "answered_elsewhere");
    expect(next.handle).not.toHaveBeenCalled();
    expect(logs[0]?.fields).toMatchObject({ resolvedBy: "person", status: "answered" });
    expect(turns(logs)).toMatchObject([{ id: "holding", outcome: "declined", reason: "answered_elsewhere" }]);
  });

  it("keeps the person's answer when it landed before the handler's, which the thread refuses", async () => {
    const answeredFirst = vi.fn(async (): Promise<AutomationStudioNeedOutcome> => {
      answer(PERSON_DONE);
      return { outcome: "resolved" };
    });
    const { port, answer, logs } = decorated([{ handler: handler("solver", answeredFirst) }]);
    expect(await ask(port, CHECK)).toEqual(PERSON_DONE);
    expect(logs[0]?.fields).toMatchObject({ resolvedBy: "person" });
  });

  it("leaves the person last once every handler declined, and their wait as the raiser gave it", async () => {
    const busy = handler("busy", vi.fn(async () => ({ outcome: "declined", reason: "not_for_me" }) as AutomationStudioNeedOutcome));
    const { port, inner, answer, logs } = decorated([{ handler: busy }]);
    const pending = ask(port, CHECK, { expiresAtMs: Date.now() + 60_000 });
    await vi.waitFor(() => expect(busy.handle).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(logs).toEqual([]);
    answer(PERSON_DONE);
    expect(await pending).toEqual(PERSON_DONE);
    expect(inner.awaitAnswer.mock.calls[0]?.[1]).toMatchObject({ expiresAtMs: expect.any(Number) });
    expect(logs[0]?.fields).toMatchObject({ resolvedBy: "person", status: "answered" });
  });

  it("stops the turn and records a cancelled need when the run is cancelled", async () => {
    const holding = handler("holding", vi.fn(async () => ({ outcome: "handed_off", untilMs: Date.now() + 10_000, final: never }) as AutomationStudioNeedOutcome));
    const { port, logs } = decorated([{ handler: holding }]);
    const run = new AbortController();
    const pending = ask(port, CHECK, { signal: run.signal });
    setTimeout(() => run.abort(), 20);
    expect(await pending).toBeUndefined();
    expect(holding.cancel).toHaveBeenCalledWith(CHECK.askId, "cancelled");
    expect(logs[0]?.fields).toMatchObject({ resolvedBy: null, status: "cancelled" });
  });

  it("never offers a hold ask to a handler: it passes straight to the person", async () => {
    const solver = handler("solver", resolves());
    const { port, inner, answer, logs } = decorated([{ handler: solver }]);
    const hold = automationStudioPersonNeededAsk(automationStudioPersonHoldAskDraft({ holdId: "h1" }), { stage: "execution" });
    const wait = {};
    const pending = ask(port, hold, wait);
    answer({ ...PERSON_DONE, askId: hold.askId });
    expect(await pending).toMatchObject({ actorId: "user.person" });
    expect(solver.handle).not.toHaveBeenCalled();
    expect(inner.awaitAnswer).toHaveBeenCalledWith(hold, wait);
    expect(logs).toEqual([]);
  });
});

describe("a permission question", () => {
  it("is only relayed: a handler's resolved is refused, nothing is settled for it, and the person answers", async () => {
    const relay = vi.fn(async (): Promise<unknown> => ({ outcome: "resolved" }));
    const pager = { id: "pager", kinds: ["permission"], relay, handle: vi.fn() } as unknown as AutomationStudioNeedHandler;
    const { port, inner, answer, settle, logs } = decorated([{ handler: pager }]);
    const wait = { expiresAtMs: Date.now() + 120_000 };
    const pending = ask(port, PERMISSION, wait);
    await vi.waitFor(() => expect(relay).toHaveBeenCalled());
    const grant: AutomationStudioAskAnswer = { askId: PERMISSION.askId, answeredAt: 3, kind: "grant", value: null, actorId: "user.person" };
    answer(grant);
    expect(await pending).toEqual(grant);
    expect(relay).toHaveBeenCalledWith(expect.objectContaining({ kind: "permission", permission: { sentence: PERMISSION.text, consequences: ["send_or_publish"] } }), expect.anything());
    expect(pager.handle).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
    expect(inner.awaitAnswer).toHaveBeenCalledWith(PERMISSION, wait);
    expect(logs[0]?.fields).toMatchObject({ needKind: "permission", resolvedBy: "person", status: "answered" });
    expect(turns(logs)).toMatchObject([{ id: "pager", outcome: "declined", reason: "refused_by_guard" }]);
  });

  it("stops at the first handler that relayed it", async () => {
    const first = { id: "first", kinds: ["permission"], relay: vi.fn(async () => ({ outcome: "declined", reason: "relayed" })) } as unknown as AutomationStudioNeedHandler;
    const second = { id: "second", kinds: ["permission"], relay: vi.fn(async () => ({ outcome: "declined", reason: "relayed" })) } as unknown as AutomationStudioNeedHandler;
    const { port, logs } = decorated([{ handler: first }, { handler: second }]);
    await port.open(PERMISSION);
    await vi.waitFor(() => expect(logs).toHaveLength(1));
    expect(second.relay).not.toHaveBeenCalled();
    expect(logs[0]?.fields).toMatchObject({ status: "not_waited", resolvedBy: null, handlers: [{ id: "first", reason: "relayed" }] });
  });
});

describe("with no handler", () => {
  it("is the port it wraps: the same calls with the same arguments, in the same order, and the same results", async () => {
    const { port, inner, answer, logs } = decorated([]);
    const wait = { expiresAtMs: 123 };
    const opened = port.open(CHECK);
    expect(inner.open).toHaveBeenCalledWith(CHECK);
    await opened;
    const waiting = port.awaitAnswer!(CHECK, wait);
    expect(inner.awaitAnswer).toHaveBeenCalledTimes(1);
    expect(inner.awaitAnswer.mock.calls[0]?.[0]).toBe(CHECK);
    expect(inner.awaitAnswer.mock.calls[0]?.[1]).toBe(wait);
    answer(PERSON_DONE);
    expect(await waiting).toBe(PERSON_DONE);
    await port.open(PERMISSION);
    expect(inner.open).toHaveBeenLastCalledWith(PERMISSION);
    expect(logs).toEqual([]);
  });

  it("keeps a port with no wait of its own without one", () => {
    const parkOnly: AutomationStudioParkingPort = { open: vi.fn() };
    expect(automationStudioNeedHandlerPort(parkOnly, { setting: () => undefined, registry: automationStudioNeedHandlerRegistry() }).awaitAnswer).toBeUndefined();
  });
});

describe("the order handlers are offered a need", () => {
  it("is the most specific layer first, then order, then id; then plugins; off drops an entry and a plugin of its id", async () => {
    const calls: string[] = [];
    const declining = (id: string): AutomationStudioNeedHandler => ({
      id,
      kinds: ["person_check"],
      handle: async () => {
        calls.push(id);
        return { outcome: "declined", reason: "not_for_me" };
      }
    });
    const factory: AutomationStudioNeedHandlerFactory = (id, registration) => (registration.url.includes("unserved") ? undefined : declining(id));
    const http = (url: string, order?: number) => ({ use: "http", kinds: ["person_check"], url, secretRef: "s", deadlineMs: 5_000, ...(order === undefined ? {} : { order }) });
    const setting: ResolvedSetting = {
      setBy: "run",
      value: { ws: http("https://a.example/ws"), "run-b": http("https://a.example/b", 1), "run-a": http("https://a.example/a", 1), "run-0": http("https://a.example/0"), gone: { use: "off" }, nobody: http("https://a.example/unserved") },
      entries: { ws: { setBy: "workspace" }, "run-b": { setBy: "run" }, "run-a": { setBy: "run" }, "run-0": { setBy: "run" }, gone: { setBy: "fluxnode" }, nobody: { setBy: "project" } }
    };
    const { port, answer, logs } = decorated([{ handler: declining("plugin") }, { handler: declining("gone") }], { setting: () => setting, factories: [factory] });
    const pending = ask(port, CHECK);
    await vi.waitFor(() => expect(calls).toHaveLength(5));
    answer(PERSON_DONE);
    await pending;
    expect(calls).toEqual(["run-0", "run-a", "run-b", "ws", "plugin"]);
    expect(turns(logs)).toMatchObject([
      { id: "run-0", level: "run" },
      { id: "run-a", level: "run" },
      { id: "run-b", level: "run" },
      { id: "nobody", level: "project", reason: "unavailable" },
      { id: "ws", level: "workspace" },
      { id: "plugin", level: "plugin" }
    ]);
  });
});

describe("the in-process registry", () => {
  it("refuses an unreadable or taken id and a deadline out of bounds, and removes what it registered", () => {
    const registry = automationStudioNeedHandlerRegistry();
    const remove = registry.register(handler("one", resolves()), { deadlineMs: 1_000 });
    expect(() => registry.register(handler("one", resolves()), { deadlineMs: 1_000 })).toThrow(/already registered/u);
    expect(() => registry.register(handler("person", resolves()), { deadlineMs: 1_000 })).toThrow(/not a handler id/u);
    expect(() => registry.register(handler("two", resolves()), { deadlineMs: 10 })).toThrow(/deadline/u);
    expect(registry.list().map((plugin) => plugin.handler.id)).toEqual(["one"]);
    remove();
    expect(registry.list()).toEqual([]);
  });
});
