// What the harness says about a call it made, and about one it never made.
//
// Two live runs -- `run-muhs8hx3-6fd929e6` and `run-muhtuizo-c458e49c` -- were
// recorded as an attempted provider request whose answer was unknown, with the
// provider and the model named, no usage, no status, and a duration seven times
// the per-call deadline. They were read for a day as DeepSeek rejecting our
// request. No request had been made: the run's budget refused the reservation,
// and the harness returned the provider it *would* have called, which is what
// the projection downstream reads as "a request happened".
//
// So these tests are about one property: every result the harness returns says,
// as a fact and not as an inference from an absence, whether a request reached
// the provider -- and where one did and was refused, it carries what the
// provider said about it.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AutomationStudioLlmBuildPurse, automationStudioLlmBuildPurseScope } from "../../build-purse/index.ts";
import type { AutomationStudioFlowInstruction } from "../../../../flows/authoring/model/index.ts";
import { createAutomationStudioDeepSeekProvider } from "../../deepseek/index.ts";
import { AutomationStudioLlmProviderError } from "../../provider-contract.ts";
import { AutomationStudioLlmRunBudgetLedger } from "../../run-budget.ts";
import type { AutomationStudioLlmProvider } from "../provider.ts";
import { automationStudioActivityHub, runWithAutomationStudioActivity } from "../../../activity/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../run-overrides/index.ts";
import { bindAutomationStudioServerSettings } from "../../../run-settings/index.ts";
import { runAutomationStudioLlmHarness } from "../run.ts";
import type { AutomationStudioLlmHarnessInput, AutomationStudioLlmTaskRequest, AutomationStudioLlmTaskResult } from "../task-request.ts";

const ANSWER = { response: { kind: "diagnosis", summary: "The control moved." } };
/** An instruction whose body must never appear in anything a refusal carries. */
const PRIVATE_INSTRUCTION: AutomationStudioFlowInstruction = {
  schemaVersion: "0.1",
  instructionId: "instruction.private",
  scope: { kind: "flow", projectId: "project.llm", flowId: "flow.checkout" },
  title: "Checkout",
  body: "PRIVATE_INSTRUCTION_BODY",
  priority: 1,
  status: "active",
  requirement: "advisory",
  createdAt: 1,
  updatedAt: 1
};

describe("what the harness claims about reaching the provider", () => {
  it("says no request was made when the run's budget refuses the reservation, and names no provider", async () => {
    // A purse that holds one call's reservation and no more (t1056: a call count no longer refuses anything).
    const budget = runBudget(0.15);
    let asked = 0;
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "deepseek", model: "deepseek-flash" },
      runTask: async () => { asked += 1; return ANSWER; }
    };
    const answered = await harness({ provider, runBudget: budget, requestId: "request.first" });
    const refused = await harness({ provider, runBudget: budget, requestId: "request.second" });

    expect(answered.providerInvocation).toBe("attempted");
    expect(refused.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm_budget.run_cost_limit");
    // The fact, stated. The three absences below cannot carry it: each one is
    // equally consistent with a call that failed.
    expect(refused.providerInvocation).toBe("not_attempted");
    expect(refused.provider).toBeUndefined();
    expect(refused.providerRefusal).toBeUndefined();
    expect(refused.usage).toBeUndefined();
    // Nor may the intervention name a provider the run never spoke to.
    expect(refused.intervention.provider).toBeUndefined();
    expect(refused.intervention.model).toBeUndefined();
    expect(asked).toBe(1);
  });

  it("says no request was made for a dry run, for a missing provider, and for a refusal it makes itself", async () => {
    const dryRun = await harness({ dryRun: true });
    const unconfigured = await harness({});
    const overBudget = await harness({
      provider: { metadata: { provider: "deepseek", model: "deepseek-flash" }, runTask: async () => ANSWER },
      tokenLimits: { maxInputTokens: 1, maxOutputTokens: 1, maxTotalTokens: 2 }
    });

    expect(dryRun.providerInvocation).toBe("not_attempted");
    expect(unconfigured.providerInvocation).toBe("not_attempted");
    expect(unconfigured.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm.provider_missing");
    expect(overBudget.providerInvocation).toBe("not_attempted");
    expect(overBudget.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm_budget.input_limit_exceeded");
  });

  it("takes how far a failed call got from the failure's own provenance, never from a guess", async () => {
    const timedOut = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw new AutomationStudioLlmProviderError("llm.provider_timeout", "private transport detail", true); }
      }
    });
    const refusedBeforeSending = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw new AutomationStudioLlmProviderError("llm.provider_request_identity_invalid", "private check detail"); }
      }
    });
    const answeredBadly = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw new AutomationStudioLlmProviderError("llm.provider_http_error", "private upstream body", false, 400); }
      }
    });

    // A deadline cannot say whether the request was in flight, and does not
    // pretend to.
    expect(timedOut.providerInvocation).toBe("unknown");
    // The adapter ran, and refused before sending anything. "The provider was
    // invoked" and "a request reached the provider" are different claims.
    expect(refusedBeforeSending.providerInvocation).toBe("not_attempted");
    expect(answeredBadly.providerInvocation).toBe("attempted");
    // The diagnostic's own metadata is untouched by any of this.
    expect(answeredBadly.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "llm.provider_http_error", message: "The LLM provider returned an unsuccessful HTTP status.", metadata: { retryable: false, providerStatus: 400 } })
    ]));
  });

  it("carries the screened refusal the provider answered with, typed, beside the failure", async () => {
    const result = await harness({
      instructions: [PRIVATE_INSTRUCTION],
      provider: deepSeek(() => new Response(
        JSON.stringify({ error: { message: "Invalid value for 'max_tokens': must be at most 8192", type: "invalid_request_error", param: "max_tokens", code: "invalid_value" } }),
        { status: 400, headers: { "content-type": "application/json" } }
      ))
    });

    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm.provider_http_error");
    expect(result.providerInvocation).toBe("attempted");
    expect(result.providerRefusal).toMatchObject({
      status: 400,
      contentType: "application/json",
      error: { code: "invalid_value", type: "invalid_request_error", param: "max_tokens", message: "Invalid value for 'max_tokens': must be at most 8192" },
      withheld: []
    });
    // The request's shape travels with it: this is the half that says what was
    // refused, and the request-id pair is the only place a duplicated call shows.
    expect(result.providerRefusal?.request).toMatchObject({ model: "deepseek-flash", taskKind: "runtime_diagnosis", requestId: "request.refused", responseFormat: "json_object" });
    // And none of the request's content: a refusal says how large each message
    // was, never what was in it.
    expect(JSON.stringify(result.providerRefusal)).not.toContain("PRIVATE_INSTRUCTION_BODY");
  });

  it("reads no refusal from a foreign object that claims one", async () => {
    const claimed = { status: 400, contentType: "application/json", bodyBytes: 12, error: { code: "invalid_value", type: null, param: null, message: "cloned claim" }, withheld: [], request: {} };
    const result = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw { code: "llm.provider_http_error", retryable: false, status: 400, message: "private upstream body", responseBody: JSON.stringify(claimed), refusal: claimed }; }
      }
    });

    // The code, the status and the retryability of a structurally typed clone
    // are read because each is checked against Core's own vocabulary. A refusal
    // record cannot be checked that way -- what makes one publishable is the
    // screen the adapter ran -- so a clone's claim is not read.
    expect(result.providerInvocation).toBe("attempted");
    expect(result.providerRefusal).toBeUndefined();
    expect(JSON.stringify(result)).not.toMatch(/cloned claim|private upstream body/);
  });

  it("says a call was made, and by whom, when one answers", async () => {
    const result = await harness({ provider: { metadata: { provider: "deepseek", model: "deepseek-flash" }, runTask: async () => ANSWER } });

    expect(result.ok).toBe(true);
    expect(result.providerInvocation).toBe("attempted");
    expect(result.provider).toEqual({ provider: "deepseek", model: "deepseek-flash" });
    expect(result.providerRefusal).toBeUndefined();
  });
});

describe("what the harness claims about retrying a temporary fault", () => {
  it("absorbs a rate limit, counts one call against the run's budget, and says what it did", async () => {
    const budget = runBudget(1);
    const provider = rateLimitedUntil(2);
    const result = await harness({ provider: provider.provider, runBudget: budget, requestId: "request.retried" });

    expect(provider.asked).toBe(3);
    expect(result.ok).toBe(true);
    expect(result.providerInvocation).toBe("attempted");
    // One question asked of the model is one call. Counting each attempt would
    // charge the run's token and cost caps twice over for one answer, and would
    // exhaust a 48-call Lab budget in sixteen questions.
    expect(budget.snapshot("run.invocation").calls).toBe(1);
    expect(result.providerRetry).toMatchObject({ retries: 2, stop: "answered", attempts: expect.any(Array) });
    expect(result.providerRetry?.attempts.map((attempt) => [attempt.attempt, attempt.code, attempt.status])).toEqual([
      [1, "llm.provider_rate_limited", 429],
      [2, "llm.provider_rate_limited", 429]
    ]);
    // And it is on the receipt as a code, because a run that survived two rate
    // limits must be able to say so: the alternative is an unexplained gap in
    // the wall clock, which is exactly how a 167-second run was misread.
    const retried = result.diagnostics.find((diagnostic) => diagnostic.code === "llm.provider_retried");
    expect(retried?.severity).toBe("info");
    expect(retried?.metadata).toMatchObject({ stop: "answered", retries: 2 });
  });

  it("reports a fault that outlived the attempts its caller allowed as the provider's fault, never as a budget refusal", async () => {
    const budget = runBudget(1);
    let asked = 0;
    const result = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { asked += 1; throw new AutomationStudioLlmProviderError("llm.provider_http_error", "private upstream body", true, 503); }
      },
      runBudget: budget,
      requestId: "request.exhausted",
      // Core sets no count of attempts (t1131); this caller allows three.
      providerRetry: { maxAttempts: 3 }
    });

    expect(asked).toBe(3);
    expect(result.ok).toBe(false);
    // The projection that stores a failed build reads the *newest* error
    // diagnostic. Reserving per attempt would have made that a
    // `llm_budget.duplicate_request`, so a provider fault would have been
    // recorded as the run running out of money.
    const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
    expect(errors.at(-1)?.code).toBe("llm.provider_http_error");
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("llm_budget.duplicate_request");
    expect(result.providerRetry?.stop).toBe("attempts_allowed");
    expect(budget.snapshot("run.invocation").calls).toBe(1);
  });

  it("reports an exhausted run budget as an exhausted run budget, and asks the provider nothing", async () => {
    const budget = runBudget(0.15);
    const provider = rateLimitedUntil(0);
    await harness({ provider: provider.provider, runBudget: budget, requestId: "request.first" });
    const refused = await harness({ provider: provider.provider, runBudget: budget, requestId: "request.second" });

    // The one call the run's purse held, and nothing after it: a spent purse is
    // not a fault a retry can absorb.
    expect(provider.asked).toBe(1);
    expect(refused.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm_budget.run_cost_limit");
    expect(refused.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("llm.provider_retried");
    expect(refused.providerInvocation).toBe("not_attempted");
    expect(refused.providerRetry).toBeUndefined();
  });

  it("asks a 400 once, and says nothing about retrying something it never retried", async () => {
    const result = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw new AutomationStudioLlmProviderError("llm.provider_http_error", "private upstream body", false, 400); }
      },
      requestId: "request.refused_deterministically"
    });

    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("llm.provider_retried");
    expect(result.providerRetry).toBeUndefined();
  });
});

/**
 * The harness, with the retry policy's waiting and its per-run allowance made
 * local to the call.
 *
 * A temporary fault is retried by default now (`../../provider-retry/`), so a
 * test that throws one would otherwise spend the backoff in real seconds and
 * charge a process-wide allowance the next test would inherit. The policy's own
 * arithmetic is proved in `provider-retry/tests/`; what these tests are about is
 * what the harness says once it has run.
 */
describe("what the harness says about a throw no adapter typed", () => {
  // t1131: a scripted model whose script was done was asked as fast as it threw (t1136).
  it("t1131 finding 12: says a long wait to the person while it stands, with what was thrown, and every wait in the step log", async () => {
    const steps = mkdtempSync(path.join(tmpdir(), "fluxiq-throw-steps-"));
    bindAutomationStudioServerSettings({ values: { "server.llmStepLogDir": steps }, from: "fluxiq.settings.json" });
    let asked = 0;
    const said: string[] = [];
    const stop = automationStudioActivityHub.subscribe((event) => { said.push(JSON.stringify({ label: event.label, detail: event.detail, status: event.status })); });
    try {
      await runWithAutomationStudioActivity({ kind: "build", id: "build.waits", projectId: "project.llm", flowId: "flow.checkout" }, async () => await harness({
        provider: {
          metadata: { provider: "scripted", model: "scripted" },
          runTask: async () => {
            asked += 1;
            if (asked > 5) return ANSWER;
            // Something new each time: the identical throw would wait for a person at its fifth.
            throw asked === 4 ? new Error("refused with Authorization: Bearer x") : new Error(`the script is done, ask ${asked}`);
          }
        }
      }));
      const logged = readdirSync(steps).filter((name) => name.endsWith("-note")).map((name) => (JSON.parse(readFileSync(path.join(steps, name, "meta.json"), "utf8")) as { line: string }).line);
      expect(logged).toEqual([
        "Asking the model failed (Error: the script is done, ask 1); asking again after 1000 ms.",
        "Asking the model failed (Error: the script is done, ask 2); asking again after 2000 ms.",
        "Asking the model failed (Error: the script is done, ask 3); asking again after 4000 ms.",
        "Asking the model failed (Error); asking again after 8000 ms.",
        "Asking the model failed (Error: the script is done, ask 5); asking again after 16000 ms."
      ]);
    } finally {
      stop();
      bindAutomationStudioServerSettings({});
      rmSync(steps, { recursive: true, force: true });
    }
    // 1, 2 and 4 seconds are over before they could be read; 8 and 16 are said, and each ends its status.
    const notes = said.filter((line) => line.includes("Asking the model failed"));
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("Asking the model failed (Error), so I am waiting 8 seconds");
    expect(notes[1]).toContain("Asking the model failed (Error: the script is done, ask 5), so I am");
    expect(notes[0]).toContain("waiting 8 seconds and then asking again; Stop works at any time.");
    expect(notes[1]).toContain("waiting 16 seconds");
    expect(notes.every((line) => line.includes("\"model_service\""))).toBe(true);
    // What the screens drop is said nowhere.
    expect(said.join("")).not.toContain("Bearer");
  });

  // `run-mun5e1ie-5aeefbbd`: the first call threw, the record said
  // `provider_transport_unknown` and nothing about the throw. The throw's own
  // account now rides on the failure's metadata, screened, and never on its
  // message -- the message is what an intervention's validation line prints.
  it("carries the class, the cause's code and the screened message on the failure's metadata", async () => {
    const result = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); }
      },
      // Asked again for ever after growing waits (t1131); what is said of it is one attempt's.
      providerRetry: { maxAttempts: 1 }
    });
    const failure = result.diagnostics.find((diagnostic) => diagnostic.code === "llm.provider_request_failed");

    expect(result.ok).toBe(false);
    expect(failure?.message).toBe("The LLM provider request failed before a valid response was returned.");
    expect(failure?.metadata).toEqual({
      retryable: true,
      providerThrow: { errorClass: "TypeError", causeCode: "ECONNRESET", message: "fetch failed" }
    });
    expect(JSON.stringify(result.intervention)).not.toContain("ECONNRESET");
  });

  it("drops a message that names a credential and keeps the codes", async () => {
    const result = await harness({
      provider: {
        metadata: { provider: "deepseek", model: "deepseek-flash" },
        runTask: async () => { throw new TypeError("request failed with Authorization: Bearer x", { cause: { code: "UND_ERR_SOCKET" } }); }
      },
      providerRetry: { maxAttempts: 1 }
    });

    expect(result.diagnostics.find((diagnostic) => diagnostic.code === "llm.provider_request_failed")?.metadata?.providerThrow)
      .toEqual({ errorClass: "TypeError", causeCode: "UND_ERR_SOCKET", withheld: ["message_credential_shaped"] });
    expect(JSON.stringify(result)).not.toContain("Bearer");
  });
});

// `run-munw7ffn-fe1cecd2`: 14 decisions refused as a malformed reply, with the
// code and nothing else on the record. The adapter's account of the reply
// rides on the failure's metadata, and the reply itself on nothing.
describe("what the harness says about a reply it could not read", () => {
  it("carries the malformed case, the finish reason, the length and the paid usage, and none of the content", async () => {
    const content = '{"kind":"diagnosis","summary":"PRIVATE_PAGE_TEXT';
    const result = await harness({
      provider: deepSeek(() => new Response(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content } }],
        usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 }
      }), { status: 200, headers: { "content-type": "application/json" } }))
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics.find((diagnostic) => diagnostic.code === "llm.provider_malformed_response")?.metadata).toEqual({
      retryable: false,
      providerReply: { case: "content_unclosed", finishReason: "stop", contentChars: content.length, usage: { inputTokens: 900, outputTokens: 40, totalTokens: 940, estimatedCostUsd: expect.any(Number) } }
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_PAGE_TEXT");
  });
});

function harness(input: Partial<AutomationStudioLlmHarnessInput>): Promise<AutomationStudioLlmTaskResult> {
  return runAutomationStudioLlmHarness({
    taskKind: "runtime_diagnosis",
    projectId: "project.llm",
    flowId: "flow.checkout",
    runId: "run.invocation",
    requestId: "request.refused",
    instructions: [],
    tokenLimits: { maxInputTokens: 8_000, maxOutputTokens: 2_000, maxTotalTokens: 10_000 },
    maxEstimatedCostUsd: 0.1,
    ...input,
    providerRetry: { wait: async () => {}, ...input.providerRetry }
  });
}

/** A run's budget whose purse is `maxEstimatedCostUsdPerRun`; each call here reserves ten cents. */
function runBudget(maxEstimatedCostUsdPerRun: number): AutomationStudioLlmRunBudgetLedger {
  return new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 100_000, maxOutputTokensPerRun: 100_000, maxEstimatedCostUsdPerRun });
}

/** A provider that meets a temporary fault for its first `failures` attempts, then answers. */
function rateLimitedUntil(failures: number): { provider: AutomationStudioLlmProvider; readonly asked: number } {
  let asked = 0;
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "deepseek", model: "deepseek-flash" },
    runTask: async () => {
      asked += 1;
      if (asked <= failures) throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", "private transport detail", true, 429);
      return ANSWER;
    }
  };
  return { provider, get asked() { return asked; } };
}

/** The real adapter, answering from a stub: what it screens is what the harness carries. */
function deepSeek(response: () => Response): AutomationStudioLlmProvider {
  return createAutomationStudioDeepSeekProvider({
    secretReference: { kind: "secret_reference", id: "secret:deepseek" },
    resolveSecret: async () => "test-secret",
    fetchImpl: (async () => response()) as typeof fetch
  });
}


it("counts internal transient transport retries once under shared build call admission", async () => {
  const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1, maxCalls: 1 });
  const provider = rateLimitedUntil(1);
  const result = await automationStudioLlmBuildPurseScope(purse, () => harness({ provider: provider.provider, requestId: "build.retry" }));
  expect(provider.asked).toBe(2);
  expect(result.ok).toBe(true);
  expect(purse.spentCalls()).toBe(1);
  const refused = await automationStudioLlmBuildPurseScope(purse, () => harness({ provider: provider.provider, requestId: "build.next" }));
  expect(refused.providerInvocation).toBe("not_attempted");
  expect(refused.provider).toBeUndefined();
  expect(refused.diagnostics.some((diagnostic) => diagnostic.code === "llm_budget.run_call_limit")).toBe(true);
  expect(provider.asked).toBe(2);
  expect(purse.spentCalls()).toBe(1);
});


it("releases an explicit unsent adapter refusal and charges a sent malformed reply once", async () => {
  const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1, maxCalls: 1 });
  const unsent = await automationStudioLlmBuildPurseScope(purse, () => harness({
    requestId: "build.unsent", provider: { metadata: { provider: "mock", model: "mock" }, runTask: async () => {
      throw new AutomationStudioLlmProviderError("llm.provider_input_budget_exceeded", "Synthetic preflight", false, undefined, { providerInvocation: "not_attempted", providerResponse: "not_received" });
    } }
  }));
  expect(unsent.providerInvocation).toBe("not_attempted");
  expect(purse.spentCalls()).toBe(0);
  const malformed = await automationStudioLlmBuildPurseScope(purse, () => harness({
    requestId: "build.malformed", provider: { metadata: { provider: "mock", model: "mock" }, runTask: async () => ({ response: "invalid", usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, estimatedCostUsd: 0.002 } }) }
  }));
  expect(malformed.ok).toBe(false);
  expect(malformed.providerInvocation).toBe("attempted");
  expect(purse.spentCalls()).toBe(1);
  expect(purse.spentUsd()).toBeCloseTo(0.002);
});

// A run's own per-call deadline (W3, t899) governs the model call, over what the caller passed.
function recordingTimeouts(seen: number[]): AutomationStudioLlmProvider {
  return {
    metadata: { provider: "mock", model: "debug-model" },
    runTask: async (request: AutomationStudioLlmTaskRequest) => {
      seen.push(request.timeoutMs);
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
      return { response: { kind: "diagnosis", summary: "Done." } };
    }
  };
}

const callWithTimeout = (provider: AutomationStudioLlmProvider, timeoutMs?: number) => runAutomationStudioLlmHarness({
  taskKind: "runtime_diagnosis", projectId: "project.llm", flowId: "flow.one", runId: "run.one", instructions: [], provider,
  tokenLimits: { maxInputTokens: 8_000, maxOutputTokens: 2_000, maxTotalTokens: 10_000 }, maxEstimatedCostUsd: 0.1,
  ...(timeoutMs !== undefined ? { timeoutMs } : {})
});

describe("the run's llmCallMs on the harness", () => {
  it("is what the provider is asked under, over the caller's timeout and the default", async () => {
    const seen: number[] = [];
    const result = await runWithAutomationStudioRunOverrides({ deadlines: { llmCallMs: 7_000 } }, () => callWithTimeout(recordingTimeouts(seen), 20_000));
    expect(result.request.timeoutMs).toBe(7_000);
    expect(seen).toEqual([7_000]);
  });

  it("changes nothing without a frame: the caller's timeout, else the 20 s default", async () => {
    const seen: number[] = [];
    await callWithTimeout(recordingTimeouts(seen), 12_000);
    await callWithTimeout(recordingTimeouts(seen));
    expect(seen).toEqual([12_000, 20_000]);
  });

  it("still refuses a value over the provider's 45 s maximum, unsent", async () => {
    const seen: number[] = [];
    const result = await runWithAutomationStudioRunOverrides({ deadlines: { llmCallMs: 60_000 } }, () => callWithTimeout(recordingTimeouts(seen)));
    expect(result.ok).toBe(false);
    expect(result.providerInvocation).toBe("not_attempted");
    expect(result.diagnostics.map((d) => d.code)).toContain("llm.provider_invalid_timeout");
    expect(seen).toEqual([]);
  });

  it("gives two concurrent runs their own deadline", async () => {
    const a: number[] = [];
    const b: number[] = [];
    await Promise.all([
      runWithAutomationStudioRunOverrides({ deadlines: { llmCallMs: 5_000 } }, () => callWithTimeout(recordingTimeouts(a))),
      runWithAutomationStudioRunOverrides({ deadlines: { llmCallMs: 30_000 } }, () => callWithTimeout(recordingTimeouts(b)))
    ]);
    expect([a, b]).toEqual([[5_000], [30_000]]);
  });
});
