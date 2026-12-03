// Reading a person's message as an instruction, with a scripted model and a
// clock that does not wait. No real provider is called.
//
// The fixture vocabulary is parsed through the same reader the endpoint uses,
// with `reauthorizes` deliberately left out: which capabilities stop for the
// person must come from Core's own gated consequence set, not from whatever the
// browser claimed.

import { beforeEach, describe, expect, it } from "vitest";
import { parseAutomationStudioPanelCapabilities } from "../../../../framework/automation-service/panel-capabilities/index.ts";
import {
  interpretAutomationStudioConversationTurn,
  parseAutomationStudioConversationDecision,
  type AutomationStudioConversationDecisionContext,
  type AutomationStudioConversationModel,
  type AutomationStudioConversationModelRequest
} from "../index.ts";

const CAPABILITIES = parseAutomationStudioPanelCapabilities([
  {
    id: "run.execute",
    title: "Run a Flow",
    summary: "Run the Flow now and wait for its answer.",
    group: "Running",
    phrases: ["run the flow", "run it", "start the flow"],
    consequences: ["create_new"],
    arguments: [
      { name: "projectId", describe: "The project it belongs to.", required: true },
      { name: "flowId", describe: "The Flow it is about.", required: true }
    ]
  },
  {
    id: "flow.delete",
    title: "Delete a Flow",
    summary: "Remove the Flow and everything it holds.",
    group: "Flows",
    phrases: ["delete the flow", "remove the flow"],
    consequences: ["delete"],
    arguments: [
      { name: "projectId", describe: "The project it belongs to.", required: true },
      { name: "flowId", describe: "The Flow it is about.", required: true },
      { name: "authorizationPin", describe: "Your PIN.", required: true }
    ]
  },
  {
    id: "flow.create",
    title: "Create a Flow",
    summary: "Make a new, empty Flow.",
    group: "Flows",
    phrases: ["new flow", "create a flow"],
    consequences: ["create_new"],
    arguments: [{ name: "name", describe: "What to call it.", required: false }]
  },
  {
    id: "flow.settings",
    title: "Change a Flow's settings",
    summary: "Change how the Flow runs.",
    group: "Settings",
    phrases: ["change the settings"],
    consequences: ["modify_existing"],
    arguments: [{ name: "flowId", describe: "The Flow it is about.", required: true }, { name: "settings", describe: "What to change.", required: true }]
  },
  {
    id: "change.reject",
    title: "Reject a change",
    summary: "Put a change the model made back the way it was.",
    group: "Versions",
    phrases: ["reject that change"],
    consequences: ["modify_existing"],
    arguments: [
      { name: "projectId", describe: "The project it belongs to.", required: true },
      { name: "adaptationId", describe: "The change to roll back.", required: true }
    ]
  }
]);

const FLOWS = [
  { flowId: "flow.kettle-1", name: "Kettle price checker" },
  { flowId: "flow.toaster-2", name: "Toaster stock watch" }
];

function context(overrides: Partial<AutomationStudioConversationDecisionContext> = {}): AutomationStudioConversationDecisionContext {
  return { projectId: "project.home", capabilities: CAPABILITIES, flows: FLOWS, onScreen: {}, ...overrides };
}

/** A model that answers from a script, one entry per call; an Error entry is thrown. */
function scripted(...answers: unknown[]): AutomationStudioConversationModel & { requests: AutomationStudioConversationModelRequest[] } {
  const requests: AutomationStudioConversationModelRequest[] = [];
  return {
    name: "scripted",
    requests,
    decide: async (request) => {
      requests.push(request);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    }
  };
}

/** A clock that never really waits: each reading is a tenth of a second on, and a wait moves it on by what was asked, so a turn's deadline still comes. */
function instant() {
  let at = 0;
  return { now: () => (at += 100), wait: async (ms: number) => { at += ms; } };
}
const INSTANT = { get now() { return instantClock.now; }, get wait() { return instantClock.wait; } };
let instantClock = instant();
beforeEach(() => { instantClock = instant(); });

it("declares the task's lasting classes in its existing interpretation call", async () => {
  const model = scripted({ intent: "task", do: "flow.create", with: { name: "Requests" }, acts: ["delete", "send_or_publish"] });
  const answer = await interpret(model, "Delete the requests and send me the list.");
  expect(answer).toMatchObject({ attempts: 1, taskActs: ["delete", "send_or_publish"], decision: { kind: "invoke" } });
  expect(model.requests).toHaveLength(1);
});

function interpret(model: AutomationStudioConversationModel | null, message: string, overrides: Partial<AutomationStudioConversationDecisionContext> = {}) {
  return interpretAutomationStudioConversationTurn({ model, message, transcript: [], transcriptWithheld: false, context: context(overrides), clock: INSTANT });
}

function providerError(code: string, retryable: boolean): Error {
  return Object.assign(new Error(`provider said ${code}`), { code, retryable });
}

describe("reading a person's message as an instruction", () => {
  it('resolves "run my kettle flow" to the run capability with the right Flow', async () => {
    const model = scripted('{"do": "run.execute", "with": {"flowId": "kettle"}}');
    const result = await interpret(model, "run my kettle flow");

    expect(result.source).toBe("model");
    expect(result.decision).toMatchObject({
      kind: "invoke",
      invocation: { capabilityId: "run.execute", arguments: { flowId: "flow.kettle-1", projectId: "project.home" }, asksFirst: false, confidence: 1 }
    });
    // The model was handed the vocabulary and the project's Flows by name.
    expect(model.requests[0]?.instructions).toContain("run.execute -- Run the Flow now");
    expect(model.requests[0]?.instructions).toContain("Kettle price checker (flow.kettle-1)");
    expect(model.requests[0]?.message).toBe("run my kettle flow");
  });

  it("resolves a garbled capability name and a misnamed argument to their closest match rather than refusing", async () => {
    const result = await interpret(scripted({ capability: "run.exectue", arguments: { flow: "Toaster stock watch" } }), "run the toaster one");
    expect(result.decision.kind).toBe("invoke");
    if (result.decision.kind !== "invoke") return;
    expect(result.decision.invocation.capabilityId).toBe("run.execute");
    expect(result.decision.invocation.requestedId).toBe("run.exectue");
    expect(result.decision.invocation.confidence).toBeLessThan(1);
    expect(result.decision.invocation.renamedArguments).toEqual({ flow: "flowId" });
    expect(result.decision.invocation.arguments.flowId).toBe("flow.toaster-2");
  });

  it("takes a paraphrased id by its words: flow.run is run.execute", async () => {
    const result = await interpret(scripted('{"do": "flow.run"}'), "run it", { onScreen: { flowId: "flow.kettle-1" } });
    expect(result.decision).toMatchObject({ kind: "invoke", invocation: { capabilityId: "run.execute", arguments: { flowId: "flow.kettle-1" } } });
  });

  it("asks first for a delete, and for nothing else, from Core's own gated set", async () => {
    const deleting = await interpret(scripted('{"do": "flow.delete", "with": {"flowId": "kettle", "authorizationPin": "1234"}}'), "delete the kettle flow");
    expect(deleting.decision).toMatchObject({ kind: "invoke", invocation: { capabilityId: "flow.delete", asksFirst: true, consequences: ["delete"] } });
    // A PIN is never taken from a model.
    if (deleting.decision.kind === "invoke") expect(deleting.decision.invocation.arguments).not.toHaveProperty("authorizationPin");

    const editing = await interpret(scripted('{"do": "flow.settings", "with": {"flowId": "kettle", "settings": {"retries": 5}}}'), "retry kettle five times");
    expect(editing.decision).toMatchObject({ kind: "invoke", invocation: { capabilityId: "flow.settings", asksFirst: false, consequences: [] } });
  });

  it("keeps the project the thread belongs to, whatever project the model wrote", async () => {
    // Live DeepSeek once wrote the Flow's id into projectId.
    const result = await interpret(scripted('{"do": "run.execute", "with": {"projectId": "flow.kettle-1", "flowId": "flow.kettle-1"}}'), "run the kettle one");
    expect(result.decision).toMatchObject({ kind: "invoke", invocation: { arguments: { projectId: "project.home", flowId: "flow.kettle-1" } } });
  });

  it("takes a Flow written where the project goes as the Flow, rather than losing it", async () => {
    // Live DeepSeek, "shw me wat ran latly on teh news one": {"do": "run.list", "with": {"projectId": "flow.news-5d0"}}.
    const result = await interpret(scripted('{"do": "run.execute", "with": {"projectId": "flow.toaster-2"}}'), "rn teh toastr one");
    expect(result.decision).toMatchObject({ kind: "invoke", invocation: { arguments: { projectId: "project.home", flowId: "flow.toaster-2" }, renamedArguments: { projectId: "flowId" } } });
  });

  it("never renames an argument onto the project, where the thread's own would overwrite it", async () => {
    // Live DeepSeek, "roll the news digest back to its previous version", against a
    // capability with no Flow argument: `flowId` was renamed to `projectId` and lost.
    const result = await interpret(scripted('{"do": "change.reject", "with": {"flowId": "Kettle price checker", "adaptationId": "adaptation.9"}}'), "reject that change on the kettle one");
    expect(result.decision).toMatchObject({ kind: "invoke", invocation: { arguments: { projectId: "project.home", adaptationId: "adaptation.9" }, droppedArguments: ["flowId"], renamedArguments: {} } });
  });

  it("asks for what a capability cannot go without, rather than running it and failing in the panel", async () => {
    const result = await interpret(scripted('{"do": "change.reject"}'), "reject that change");
    expect(result.decision).toEqual({ kind: "clarify", question: 'To "Reject a change" I still need the change to roll back. What should I use?' });
  });

  it("asks one question when a Flow is needed and several could be meant", async () => {
    const result = await interpret(scripted('{"do": "run.execute"}'), "run a flow");
    expect(result.decision.kind).toBe("clarify");
    if (result.decision.kind === "clarify") expect(result.decision.question).toContain('"Kettle price checker" or "Toaster stock watch"');
  });

  it("passes the model's own question and reply through", async () => {
    expect((await interpret(scripted('{"ask": "Which site?"}'), "check prices")).decision).toEqual({ kind: "clarify", question: "Which site?" });
    expect((await interpret(scripted("Happy to help."), "thanks")).decision).toEqual({ kind: "reply", text: "Happy to help." });
  });

  it("retries a transient failure and succeeds", async () => {
    const model = scripted(providerError("llm.provider_timeout", true), '{"do": "flow.create", "with": {"name": "Weather"}}');
    const result = await interpret(model, "make a weather flow");
    expect(result).toMatchObject({ source: "model", attempts: 2, decision: { kind: "invoke", invocation: { capabilityId: "flow.create", arguments: { name: "Weather" } } } });
  });

  it("asks again, with the reason, when the answer tried to be an object and could not be read", async () => {
    const model = scripted('{"do": "run.execute", "with": {', '{"intent": "conversation", "reply": "Done reading."}');
    const result = await interpret(model, "anything");
    expect(result.attempts).toBe(2);
    expect(model.requests[1]?.correction).toContain("could not be read");
  });

  it("does not retry a failure the provider says will not change, and reads the words itself", async () => {
    const model = scripted(providerError("llm.provider_auth_failed", false));
    const result = await interpret(model, "run my kettle flow");
    expect(model.requests).toHaveLength(1);
    expect(result).toMatchObject({
      source: "closest_match",
      modelProblem: "the model's credentials were not accepted",
      decision: { kind: "invoke", invocation: { capabilityId: "run.execute", arguments: { flowId: "flow.kettle-1" } } }
    });
  });

  it("keeps trying past three failed attempts while the turn's deadline lasts (t1131)", async () => {
    const unreachable = Array.from({ length: 5 }, () => providerError("llm.provider_network_error", true));
    const model = scripted(...unreachable, '{"do": "flow.create", "with": {"name": "Weather"}}');
    const result = await interpret(model, "make a weather flow");
    expect(model.requests).toHaveLength(6);
    expect(result).toMatchObject({ source: "model", attempts: 6, decision: { kind: "invoke" } });
  });

  it("still answers, from the words, when the model cannot be reached before the deadline", async () => {
    const failing: AutomationStudioConversationModel = { name: "unreachable", decide: async () => { throw providerError("llm.provider_network_error", true); } };
    const result = await interpret(failing, "good morning");
    expect(result.attempts).toBeGreaterThan(3);
    expect(result.source).toBe("closest_match");
    expect(result.decision.kind).toBe("reply");
  });

  // A8 wave 4 (t613): a DeepSeek attempt went on after its signal fired, and
  // the turn waited on it. Each attempt now ends on Core's own timer.
  it("ends an attempt on time when the model ignores its signal, and says the model did not answer in time", async () => {
    const signals: AbortSignal[] = [];
    const deaf: AutomationStudioConversationModel = {
      name: "deaf",
      decide: (_request, execution) => {
        signals.push(execution.signal);
        return new Promise(() => undefined);
      }
    };
    const started = Date.now();
    const result = await interpretAutomationStudioConversationTurn({
      model: deaf, message: "good morning", transcript: [], transcriptWithheld: false, context: context(), clock: INSTANT,
      limits: { attemptTimeoutMs: 60, deadlineMs: 2_000, backoffMs: 0 }
    });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result).toMatchObject({ source: "closest_match", modelProblem: "the model did not answer in time" });
    // Every attempt was still told to stop.
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  // t1131 finding 18: each is a paid call, and distinct ones were asked again as fast as they came until the deadline.
  it("t1131 finding 18: unreadable answers in a row are asked again at the decision loop's pace", async () => {
    const waits: number[] = [];
    let now = 0;
    let asked = 0;
    const garbled: AutomationStudioConversationModel = {
      name: "garbled",
      decide: async () => {
        asked += 1;
        return `{"do": ${asked}`;
      }
    };
    const clock = {
      now: () => now,
      wait: async (ms: number) => {
        waits.push(ms);
        now += ms;
      }
    };
    const result = await interpretAutomationStudioConversationTurn({ model: garbled, message: "good morning", transcript: [], transcriptWithheld: false, context: context(), clock });
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 9_000]);
    expect(asked).toBe(6);
    expect(result).toMatchObject({ source: "closest_match", attempts: 6 });
  });

  it("t1131 finding 14: a provider that says to come back past the turn's deadline is asked once", async () => {
    let asked = 0;
    const busy: AutomationStudioConversationModel = {
      name: "busy",
      decide: async () => {
        asked += 1;
        throw Object.assign(new Error("busy"), { code: "llm.provider_rate_limited", retryable: true, retryAfterMs: 3_600_000 });
      }
    };
    const result = await interpretAutomationStudioConversationTurn({ model: busy, message: "good morning", transcript: [], transcriptWithheld: false, context: context(), clock: INSTANT });
    expect(asked).toBe(1);
    expect(result).toMatchObject({ source: "closest_match", modelProblem: "the model was too busy to answer" });
  });

  it("acts on the words with no model connected at all", async () => {
    const result = await interpret(null, "please delete the toaster flow");
    expect(result).toMatchObject({
      source: "closest_match",
      attempts: 0,
      decision: { kind: "invoke", invocation: { capabilityId: "flow.delete", asksFirst: true, arguments: { flowId: "flow.toaster-2" } } }
    });
    expect((await interpret(null, "what can you do?")).decision).toMatchObject({ kind: "reply", text: expect.stringContaining("Run a Flow") });
  });

  // The reading's cost goes to a Flow the turn builds (t234 W9), so every
  // attempt it paid for is counted, the unreadable ones included.
  it("sums what each priced attempt cost, and carries nothing for a model that does not price", async () => {
    const answers = ['{"do": ', '{"do": "run.execute", "with": {"flowId": "kettle"}}'];
    const pricing: AutomationStudioConversationModel = {
      name: "pricing",
      decide: async (_request, execution) => {
        execution.paid?.(0.0002);
        return answers.shift();
      }
    };
    const priced = await interpret(pricing, "run my kettle flow");
    expect(priced).toMatchObject({ source: "model", attempts: 2 });
    expect(priced.costUsd).toBeCloseTo(0.0004, 12);
    // How many calls that sums travels beside it: the Flow spend's "chat" calls (t728).
    expect(priced.pricedCalls).toBe(2);

    // Every attempt failed: Core read the words itself, and what the attempts cost is still counted.
    const failing: AutomationStudioConversationModel = {
      name: "pricing-then-failing",
      decide: async (_request, execution) => {
        execution.paid?.(0.0001);
        throw providerError("llm.provider_malformed_response", true);
      }
    };
    const fellBack = await interpret(failing, "run my kettle flow");
    expect(fellBack).toMatchObject({ source: "closest_match" });
    expect(fellBack.costUsd).toBeCloseTo(0.0001 * fellBack.attempts, 12);
    expect(fellBack.pricedCalls).toBe(fellBack.attempts);

    expect(await interpret(scripted('{"do": "run.execute", "with": {"flowId": "kettle"}}'), "run my kettle flow")).not.toHaveProperty("costUsd");
    expect(await interpret(null, "run my kettle flow")).not.toHaveProperty("costUsd");
    expect(await interpret(null, "run my kettle flow")).not.toHaveProperty("pricedCalls");
  });

  it("tells the person an empty model account in words, not a code", async () => {
    const broke: AutomationStudioConversationModel = { name: "broke", decide: async () => { throw providerError("llm.provider_balance_exhausted", false); } };
    const answer = await interpret(broke, "run my kettle flow");
    expect(answer).toMatchObject({ attempts: 1 });
    expect(answer.modelProblem).toContain("balance has run out");
    expect(answer.modelProblem).not.toContain("llm.");
  });
});

describe("the answer a model writes, read forgivingly", () => {
  const read = (raw: unknown) => parseAutomationStudioConversationDecision(raw, context());

  it("reads a fenced block, prose around the object, and other names for the same fields", () => {
    expect(read('Sure!\n```json\n{"action": "invoke", "capability_id": "flow.create", "params": {"name": "Weather"}}\n```')).toMatchObject({
      kind: "invoke",
      invocation: { capabilityId: "flow.create", arguments: { name: "Weather" } }
    });
    expect(read({ type: "clarify", question: "Which one?" })).toEqual({ kind: "clarify", question: "Which one?" });
    expect(read({ output: '{"reply": "hello"}' })).toEqual({ kind: "reply", text: "hello" });
  });

  it("takes arguments written as a JSON string", () => {
    expect(read({ do: "run.execute", with: '{"flowId": "flow.kettle-1"}' })).toMatchObject({ kind: "invoke", invocation: { arguments: { flowId: "flow.kettle-1" } } });
  });

  it("reads plain words as a reply, and answers null only for a broken object", () => {
    expect(read("I can do that later.")).toEqual({ kind: "reply", text: "I can do that later." });
    expect(read('{"do": ')).toBeNull();
  });
});

describe("a message when the model key is missing", () => {
  const keyless = (message: string): AutomationStudioConversationModel => ({ name: "keyless", decide: async () => { throw Object.assign(new Error(message), { code: "llm.provider_secret_unavailable" }); } });

  it("gets exactly the setup reply, with no unrelated example", async () => {
    const result = await interpret(keyless("There is no enabled DeepSeek key of yours in Secret Keys."), "make me a thing that is unrelated to anything");
    expect(result.decision).toEqual({ kind: "reply", text: "No model key is set up yet, so add one in Settings, under AI keys." });
    expect(result.keySetup).toBe(true);
  });

  it("still runs a saved Flow it is confidently asked for, since running one needs no model", async () => {
    const result = await interpret(keyless("There is no enabled DeepSeek key of yours in Secret Keys."), "run my kettle flow");
    expect(result).toMatchObject({
      source: "closest_match",
      decision: { kind: "invoke", invocation: { capabilityId: "run.execute", arguments: { flowId: "flow.kettle-1" } } }
    });
    expect(result.keySetup).toBeUndefined();
  });

  it("keeps its own words for a saved key that needs one sign-in", async () => {
    const result = await interpret(keyless("This saved key requires recovery from its original encryption material."), "hello there");
    expect(result.decision).toMatchObject({ kind: "reply", text: expect.stringContaining("needs one sign-in to the panel to upgrade it") });
  });
});

describe("a message when the model cannot be reached for an access reason (t924)", () => {
  const key = { id: "claude", name: "Claude", provider: "anthropic" as const, model: "claude-sonnet-4-5" };
  const failing = (access: unknown, retryable = false): AutomationStudioConversationModel & { calls: number } => {
    const model = {
      name: "access",
      calls: 0,
      decide: async () => {
        model.calls += 1;
        throw Object.assign(new Error("access"), { code: "llm.provider_secret_unavailable", retryable, access });
      }
    };
    return model;
  };

  it("answers with the state's own words when the provider refused the saved key, and carries the state", async () => {
    const access = { status: "provider_refused", message: "Anthropic (Claude) refused the saved model key, so check or replace it in Settings, under AI keys.", key, lastCall: { outcome: "provider_refused", atMs: 1 } };
    const model = failing(access);
    const result = await interpret(model, "make me a thing that is unrelated to anything");
    expect(result.decision).toEqual({ kind: "reply", text: access.message });
    expect(result).toMatchObject({ keySetup: true, modelAccess: access, attempts: 1 });
    expect(model.calls).toBe(1);
  });

  it("tries a provider out of reach again before naming it", async () => {
    const access = { status: "provider_unreachable", message: "Anthropic (Claude) could not be reached, so check this server's internet connection and try again.", key, lastCall: { outcome: "provider_unreachable", atMs: 1 } };
    const model = failing(access, true);
    const result = await interpret(model, "hello there");
    // Tried again for as long as the turn's deadline lasts, not three times (t1131).
    expect(model.calls).toBeGreaterThan(3);
    expect(result.decision).toEqual({ kind: "reply", text: access.message });
  });

  it("still runs a saved Flow it is confidently asked for, and says why the model was not used", async () => {
    const access = { status: "key_unopenable", message: "The saved model key could not be opened because its stored value is damaged, so add it again in Settings, under AI keys.", key, lastCall: null, unopenableCode: "ciphertext_invalid" };
    const result = await interpret(failing(access), "run my kettle flow");
    expect(result).toMatchObject({ source: "closest_match", decision: { kind: "invoke" }, modelAccess: access });
    expect(result.modelProblem).toMatch(/^the model could not be used: The saved model key could not be opened/u);
  });

  it("ignores a carried state that does not read as one", async () => {
    const result = await interpret(failing({ status: "ready" }), "hello there");
    expect(result.modelAccess).toBeUndefined();
  });
});
