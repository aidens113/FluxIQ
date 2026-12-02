import { describe, expect, it } from "vitest";

import { AUTOMATION_STUDIO_LLM_PROVIDER_PREFLIGHT_ERROR_CODES } from "../../../../llm/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_ACCOUNTED_BYTES_MAX } from "../../../../loop-limits/index.ts";

/** The ceiling a loop's turns and calls were once held to, which readers of a record were bounded by (t1056 removed it). */
const OLD_LOOP_CEILING = 64;
import { flowBootstrapHarnessFailure, flowBootstrapPhaseFailure, parseAutomationStudioFlowBootstrapFailureDiagnostic, parseAutomationStudioFlowBootstrapGenerationError } from "../index.ts";

describe("Flow Bootstrap generation failure diagnostics", () => {

  it("projects provider failures into a bounded, sanitized public diagnostic", () => {
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "attempted",
      diagnostics: [{ severity: "error", code: "llm.provider_http_error", message: "must not escape", metadata: { retryable: false, providerStatus: 400, privateBody: "must not escape" } }],
      request: {
        requestId: "request.one",
        idempotencyKey: "idempotency.one",
        taskKind: "flow_bootstrap",
        promptVersion: "automation-studio.flow-bootstrap.v1",
        expectedOutput: "flow_bootstrap",
        context: { schemaVersion: "0.1", taskKind: "flow_bootstrap", promptVersion: "automation-studio.flow-bootstrap.v1", projectId: "project.one", flowId: "flow.one", instructions: { instructionIds: [], instructions: [], diagnostics: [], tokenBudget: 384, estimatedTokens: 0 } },
        tokenLimits: { maxInputTokens: 2000, maxOutputTokens: 512, maxTotalTokens: 3000 },
        estimatedInputTokens: 1996,
        maxEstimatedCostUsd: 0.25,
        timeoutMs: 20_000
      },
      provider: { provider: "deepseek", model: "deepseek-flash" }
    });

    expect(failure.diagnostic).toEqual({
      code: "flow_bootstrap.provider_http_error",
      stage: "provider_request",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      accounting: { requestId: "request.one", estimatedInputTokens: 1996, provider: "deepseek", model: "deepseek-flash", providerStatus: 400 }
    });
    expect(JSON.stringify(failure.diagnostic)).not.toContain("must not escape");
  });

  it("parses exact public diagnostics and rejects extra, secret-shaped, or unbounded fields", () => {
    const valid = {
      code: "flow_bootstrap.provider_http_error",
      stage: "provider_request",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      accounting: { requestId: "request.one", estimatedInputTokens: 1996, provider: "deepseek", model: "deepseek-flash", providerStatus: 400 }
    };
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(valid)).toEqual(valid);
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, code: "flow_bootstrap.invalid_input", stage: "pre_provider_validation", providerInvocation: "not_attempted", providerResponse: "not_received", accounting: undefined })).toEqual({ code: "flow_bootstrap.invalid_input", stage: "pre_provider_validation", retryable: false, providerInvocation: "not_attempted", providerResponse: "not_received" });
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, prompt: "private" })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, accounting: { ...valid.accounting, authorization: "private" } })).toBeNull();
    // A build's totals add up every call it made, and no count of its calls has a ceiling (t1056), so they are bounded by
    // nothing but being whole numbers: past the old sixty-four calls at one request's ceiling, and refused only when not.
    const pastOld = OLD_LOOP_CEILING * 1_000_000 + 1;
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, accounting: { ...valid.accounting, estimatedInputTokens: 50_001, totalTokens: 60_000 } })).toMatchObject({ accounting: { estimatedInputTokens: 50_001, totalTokens: 60_000 } });
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, accounting: { ...valid.accounting, estimatedInputTokens: pastOld, totalTokens: pastOld } })).toMatchObject({ accounting: { estimatedInputTokens: pastOld, totalTokens: pastOld } });
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, accounting: { ...valid.accounting, estimatedInputTokens: 1.5 } })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, accounting: { ...valid.accounting, totalTokens: -1 } })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, stage: "raw_provider_body" })).toBeNull();
  });

  it("accepts only bounded categorical evidence steps", () => {
    const valid = {
      code: "flow_bootstrap.evidence_tool_failed",
      stage: "provider_output_validation",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      evidenceLoop: {
        iterationCount: 2,
        decisionCount: 2,
        toolCallCount: 1,
        evidenceBytes: 123,
        steps: [{ toolId: "web.click", effectApplied: false, resultCode: "target.not_found" }]
      }
    };
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(valid)).toEqual(valid);
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({
      ...valid,
      evidenceLoop: { ...valid.evidenceLoop, steps: [{ toolId: "web.click", resultCode: "private result text!" }] }
    })).toBeNull();
    // Bounded by nothing but being whole numbers (t1056): no count of a round's turns or calls has a ceiling, so a build
    // that ran past the old sixty-four in every live round a build may run reads back whole -- the old ceiling refused
    // such a record and replaced its named reason with a generic transport failure. A build that could not finish
    // publishes all of its rounds, not the last one's alone (t214).
    // Twice the six live rounds a build once ran at most: no count of rounds ends a build either (t1056).
    const rounds = 12;
    const longest = (OLD_LOOP_CEILING + 1) * rounds + 1;
    const long = {
      ...valid,
      evidenceLoop: { iterationCount: longest, decisionCount: longest, toolCallCount: longest, evidenceBytes: 123, steps: Array.from({ length: longest }, () => ({ toolId: "web.click" })) }
    };
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(long)).toEqual(long);
    for (const field of ["iterationCount", "decisionCount", "toolCallCount"] as const) {
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...long, evidenceLoop: { ...long.evidenceLoop, [field]: 2.5 } })).toBeNull();
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...long, evidenceLoop: { ...long.evidenceLoop, [field]: -1 } })).toBeNull();
    }
  });

  // The trap this phase was written around.
  //
  // `parseEvidenceLoopCounts` gates each step with `hasExactFields`, which
  // rejects a record carrying any field it was not told about -- and a rejected
  // step returns `null` for the *whole* diagnostic, so the build's named reason
  // is replaced by a generic transport failure. Widening the step the builder
  // emits without widening that allow-list in lockstep therefore does not make
  // a record arrive short; it makes the record disappear, and the phase buys
  // nothing while every gate stays green. These rows are the proof that the two
  // sides agree, field by field.
  describe("the published step and the allow-list that parses it", () => {
    const widened = {
      code: "flow_bootstrap.evidence_iteration_limit",
      stage: "provider_output_validation",
      // An ending that ran out of turns is retryable, and the reader computes
      // that from the same table the producer writes it from.
      retryable: true,
      providerInvocation: "attempted",
      providerResponse: "received",
      evidenceLoop: {
        iterationCount: 2,
        decisionCount: 2,
        toolCallCount: 1,
        evidenceBytes: 640,
        exhausted: { bound: "iterations", maxIterations: 2, iterations: 2, draftSteps: 2, proposableSteps: 1, completionAttempts: 0 },
        steps: [{
          toolId: "web.dom.click",
          iteration: 1,
          callId: "initial.web.dom.click",
          effectApplied: true,
          resultCode: "web.action.rejected.target_unobserved",
          resultReason: "column_not_in_detected_list",
          nodeId: "web.output.dom-click",
          evidenceBytes: 640,
          amended: 1,
          amendmentsRefused: [{ step: 2, reason: "already_so" }],
          progress: { draftRevisionBefore: 1, draftRevisionAfter: 2, pageState: "unchanged", draftState: "changed", answerabilityState: "first_observed" },
          draftChange: { targetedStepIds: ["d1"], appliedCount: 1, refusedCount: 1, keptStepCount: 2 },
          draft: { bytes: 640, budget: 4_096, steps: 2, instructionBytes: 128, unlisted: 1 },
          answerability: { recordsRequested: true, recordProducerPresent: false, recordStorePresent: false, issueCode: "bootstrap.cannot_answer_instruction" },
          at: 1_758_672_000_000,
          usage: { inputTokens: 900, outputTokens: 60, totalTokens: 960, cacheHitInputTokens: 700, cacheMissInputTokens: 200, estimatedCostUsd: 0.0004 }
        }]
      }
    };

    it("parses a step carrying every field the step type declares, rather than rejecting the whole diagnostic", () => {
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(widened)).toEqual(widened);
    });

    it("still rejects a step carrying a field nothing declares, which is what makes the lockstep matter", () => {
      const step = { ...widened.evidenceLoop.steps[0], promptText: "what the model was shown" };

      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...widened, evidenceLoop: { ...widened.evidenceLoop, steps: [step] } })).toBeNull();
    });

    it("refuses a widened field whose value is out of bounds, so a number cannot arrive as anything it likes", () => {
      const widenedStep = widened.evidenceLoop.steps[0];
      if (!widenedStep) throw new Error("The widened diagnostic fixture must contain its representative step.");
      const bad: Array<Record<string, unknown>> = [
        { iteration: 2.5 },
        { iteration: -1 },
        { evidenceBytes: AUTOMATION_STUDIO_LLM_EVIDENCE_ACCOUNTED_BYTES_MAX + 1 },
        { at: -1 },
        { at: 4_102_444_800_001 },
        { at: 1.5 },
        { callId: "an id with spaces in it" },
        { progress: { ...widenedStep.progress, draftRevisionAfter: -1 } },
        { draftChange: { ...widenedStep.draftChange, targetedStepIds: ["private id"] } },
        // More listed and unlisted steps than the largest Flow the size setting allows could represent.
        { draft: { ...widenedStep.draft, unlisted: 1.5 } },
        { answerability: { ...widenedStep.answerability, issueCode: "private prose" } },
        { usage: { inputTokens: -1 } },
        { usage: { estimatedCostUsd: 11 } },
        { usage: { promptText: "what the model was shown" } }
      ];
      for (const override of bad) {
        const step = { ...widened.evidenceLoop.steps[0], ...override };

        expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...widened, evidenceLoop: { ...widened.evidenceLoop, steps: [step] } })).toBeNull();
      }
    });

    it("parses a step written before the widening, so an older record is not thrown away", () => {
      const old = { ...widened, evidenceLoop: { ...widened.evidenceLoop, steps: [{ toolId: "web.dom.click", effectApplied: true, resultCode: "web.action.rejected.target_unobserved" }] } };

      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(old)).toEqual(old);
    });
  });

  it("carries a refused plan's issue codes, bounded, and refuses a record whose codes are not codes", () => {
    const valid = {
      code: "flow_bootstrap.evidence_completion_plan_invalid",
      stage: "provider_output_validation",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      issueCodes: ["bootstrap.invalid_parameter_value"]
    };
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(valid)).toEqual(valid);
    for (const issueCodes of [[], ["not a code"], Array.from({ length: 17 }, (_, index) => `bootstrap.code_${index}`), "bootstrap.invalid_parameter_value"]) {
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, issueCodes })).toBeNull();
    }
  });

  it("parses a canonical foreign-constructor error without relying on class identity", () => {
    const diagnostic = {
      code: "flow_bootstrap.provider_http_error",
      stage: "provider_request",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "unknown"
    };
    const foreignError = Object.assign(
      new Error("Flow Bootstrap generation failed (flow_bootstrap.provider_http_error)."),
      { name: "AutomationStudioFlowBootstrapGenerationError", diagnostic, rawResponse: "must not escape" }
    );
    expect(parseAutomationStudioFlowBootstrapGenerationError(foreignError)).toEqual(diagnostic);
  });

  it("rejects spoofed, noncanonical, malformed, and hostile structural errors", () => {
    const diagnostic = {
      code: "llm.provider_http_error",
      stage: "provider_request",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received"
    };
    const message = "Flow Bootstrap generation failed (llm.provider_http_error).";
    expect(parseAutomationStudioFlowBootstrapGenerationError({ name: "OtherError", message, diagnostic })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapGenerationError({ message, diagnostic })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapGenerationError({ name: "AutomationStudioFlowBootstrapGenerationError", message: "raw upstream", diagnostic })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapGenerationError({ name: "AutomationStudioFlowBootstrapGenerationError", message, diagnostic: { ...diagnostic, rawResponse: "private" } })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapGenerationError(new Proxy({}, { get: () => { throw new Error("hostile getter"); } }))).toBeNull();
  });

  it("reports provider call and response state truthfully for harness failures", () => {
    const request = { requestId: "request.truth", estimatedInputTokens: 100 } as any;
    expect(flowBootstrapHarnessFailure({
      providerInvocation: "not_attempted",
      diagnostics: [{ severity: "error", code: "llm_budget.input_limit_exceeded", message: "private budget detail" }],
      request
    }).diagnostic).toMatchObject({
      code: "flow_bootstrap.pre_provider_input_limit_exceeded",
      stage: "pre_provider_validation",
      providerInvocation: "not_attempted",
      providerResponse: "not_received",
      accounting: { requestId: "request.truth", estimatedInputTokens: 100 }
    });
    expect(flowBootstrapHarnessFailure({
      providerInvocation: "attempted",
      diagnostics: [{ severity: "error", code: "llm_output.invalid_provider_result", message: "private output detail" }],
      request,
      provider: { provider: "mock-production", model: "mock-bootstrap" }
    }).diagnostic).toMatchObject({
      stage: "provider_output_validation",
      providerInvocation: "attempted",
      providerResponse: "received"
    });
  });

  it("forwards ambiguous harness provenance instead of inferring an attempt from provider metadata", () => {
    const diagnostic = flowBootstrapHarnessFailure({
      providerInvocation: "unknown",
      diagnostics: [{ severity: "error", code: "llm.provider_timeout", message: "private timeout detail" }],
      request: { requestId: "request.timeout", estimatedInputTokens: 100 } as any,
      provider: { provider: "mock-production", model: "mock-bootstrap" }
    }).diagnostic;

    expect(diagnostic).toMatchObject({
      code: "flow_bootstrap.provider_timeout",
      stage: "provider_request",
      providerInvocation: "unknown",
      providerResponse: "not_received"
    });
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(diagnostic)).toEqual(diagnostic);
    expect(JSON.stringify(diagnostic)).not.toContain("private timeout detail");
  });

  it("parses back every pre-provider failure Core produces, with accounting only where the harness keeps it", () => {
    const fallback = flowBootstrapPhaseFailure("pre_provider_validation").diagnostic;
    expect(fallback.code).toBe("flow_bootstrap.pre_provider_validation_failed");
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(fallback)).toEqual(fallback);
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({
      ...fallback,
      accounting: { requestId: "request.private", estimatedInputTokens: 1 }
    })).toBeNull();

    const request = { requestId: "request.harness", estimatedInputTokens: 100 } as any;
    for (const [code, expectedCode] of [
      ["llm_budget.input_limit_exceeded", "flow_bootstrap.pre_provider_input_limit_exceeded"],
      ["bootstrap.catalog_empty", "flow_bootstrap.pre_provider_context_invalid"],
      ["llm.private_unrecognised", "flow_bootstrap.harness_preflight_failed"]
    ] as const) {
      const harness = flowBootstrapHarnessFailure({ diagnostics: [{ severity: "error", code, message: "private" }], request, providerInvocation: "not_attempted" }).diagnostic;
      expect(harness.code).toBe(expectedCode);
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(harness)).toEqual(harness);
      const { accounting: _accounting, ...withoutAccounting } = harness;
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(withoutAccounting)).toBeNull();
    }
  });

  it("projects length-limited provider output to the exact sanitized output-validation diagnostic", () => {
    const partialContent = '{"kind":"flow_bootstrap","private":"must not escape"';
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "attempted",
      diagnostics: [{ severity: "error", code: "llm.provider_output_truncated", message: partialContent, metadata: { rawResponse: partialContent } }],
      request: { requestId: "request.truncated", estimatedInputTokens: 1_996 } as any,
      provider: { provider: "deepseek", model: "deepseek-flash" },
      usage: { inputTokens: 1_996, outputTokens: 512, totalTokens: 2_508 }
    });

    expect(failure.diagnostic).toEqual({
      code: "flow_bootstrap.provider_output_truncated",
      stage: "provider_output_validation",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      accounting: { requestId: "request.truncated", estimatedInputTokens: 1_996, provider: "deepseek", model: "deepseek-flash", inputTokens: 1_996, outputTokens: 512, totalTokens: 2_508 }
    });
    expect(JSON.stringify(failure)).not.toContain(partialContent);
  });

  it("projects structurally invalid provider output without exposing provider content or issue paths", () => {
    const privateDetail = "plan.subflows[0].nodes[0].private";
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "attempted",
      diagnostics: [{ severity: "error", code: "llm.provider_output_invalid", message: privateDetail, metadata: { rawResponse: privateDetail } }],
      request: { requestId: "request.invalid-output", estimatedInputTokens: 1_000 } as any,
      provider: { provider: "deepseek", model: "deepseek-flash" }
    });

    expect(failure.diagnostic).toEqual({
      code: "flow_bootstrap.provider_output_invalid",
      stage: "provider_output_validation",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      accounting: { requestId: "request.invalid-output", estimatedInputTokens: 1_000, provider: "deepseek", model: "deepseek-flash" }
    });
    expect(JSON.stringify(failure)).not.toContain(privateDetail);
  });

  it("does not let an earlier instruction diagnostic mask the appended provider failure", () => {
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "not_attempted",
      diagnostics: [
        { severity: "error", code: "instruction.invalid_scope", message: "private instruction detail" },
        { severity: "error", code: "llm.provider_request_limits_invalid", message: "private provider detail", metadata: { retryable: false } }
      ],
      request: { requestId: "request.ordered", estimatedInputTokens: 1_000 } as any,
      provider: { provider: "deepseek", model: "deepseek-flash" }
    });
    expect(failure.diagnostic).toMatchObject({
      code: "flow_bootstrap.provider_request_limits_invalid",
      stage: "provider_request",
      providerInvocation: "not_attempted",
      providerResponse: "not_received"
    });
    expect(JSON.stringify(failure)).not.toMatch(/private instruction|private provider/);
  });

  // They were one code on both sides, so a Flow bootstrap refused before its
  // request was sent could not say which check refused it.
  it.each(AUTOMATION_STUDIO_LLM_PROVIDER_PREFLIGHT_ERROR_CODES)("keeps the provider's pre-flight refusal %s as its own parseable code", (code) => {
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "not_attempted",
      diagnostics: [{ severity: "error", code, message: "private provider detail", metadata: { retryable: false } }],
      request: { requestId: "request.refused", estimatedInputTokens: 1_000 } as any,
      provider: { provider: "deepseek", model: "deepseek-flash" }
    });
    expect(failure.diagnostic).toMatchObject({
      code: code.replace(/^llm\./u, "flow_bootstrap."),
      stage: "provider_request",
      retryable: false,
      providerResponse: "not_received"
    });
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(failure.diagnostic)).toEqual(failure.diagnostic);
  });

  it("still parses a stored diagnostic carrying the retired combined refusal code", () => {
    const stored = { code: "flow_bootstrap.provider_configuration_invalid", stage: "provider_request", retryable: false, providerInvocation: "attempted", providerResponse: "not_received" };
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(stored)).toEqual(stored);
  });

  it("projects valid but over-limit provider usage without exposing raw counts", () => {
    const privateUsage = "prompt=2001 completion=512 total=2513";
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "attempted",
      diagnostics: [{ severity: "error", code: "llm.provider_usage_limit_exceeded", message: privateUsage, metadata: { rawUsage: privateUsage } }],
      request: { requestId: "request.usage-limit", estimatedInputTokens: 1_000 } as any,
      provider: { provider: "deepseek", model: "deepseek-flash" }
    });

    expect(failure.diagnostic).toEqual({
      code: "flow_bootstrap.provider_usage_limit_exceeded",
      stage: "provider_output_validation",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      accounting: { requestId: "request.usage-limit", estimatedInputTokens: 1_000, provider: "deepseek", model: "deepseek-flash" }
    });
    expect(JSON.stringify(failure)).not.toContain(privateUsage);
  });

  it("projects padding-only truncation without exposing provider content", () => {
    const providerContent = " \n\t ";
    const failure = flowBootstrapHarnessFailure({
      providerInvocation: "attempted",
      diagnostics: [{ severity: "error", code: "llm.provider_output_padding_truncated", message: providerContent, metadata: { rawResponse: providerContent } }],
      request: { requestId: "request.padding", estimatedInputTokens: 1_996 } as any,
      provider: { provider: "deepseek", model: "deepseek-flash" },
      usage: { inputTokens: 1_996, outputTokens: 512, totalTokens: 2_508 }
    });

    expect(failure.diagnostic).toEqual({
      code: "flow_bootstrap.provider_output_padding_truncated",
      stage: "provider_output_validation",
      retryable: false,
      providerInvocation: "attempted",
      providerResponse: "received",
      accounting: { requestId: "request.padding", estimatedInputTokens: 1_996, provider: "deepseek", model: "deepseek-flash", inputTokens: 1_996, outputTokens: 512, totalTokens: 2_508 }
    });
    expect(Object.values(failure.diagnostic)).not.toContain(providerContent);
  });

  it("enforces fixed reason-code stage semantics and falls back on cross-stage construction", () => {
    const valid = {
      code: "flow_bootstrap.active_instructions_required",
      stage: "pre_provider_validation",
      retryable: false,
      providerInvocation: "not_attempted",
      providerResponse: "not_received"
    };
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(valid)).toEqual(valid);
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, stage: "provider_resolution" })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, retryable: true })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, providerInvocation: "attempted" })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({ ...valid, providerResponse: "unknown" })).toBeNull();
    expect(parseAutomationStudioFlowBootstrapFailureDiagnostic({
      ...valid,
      accounting: { requestId: "request.private", estimatedInputTokens: 1 }
    })).toBeNull();

    expect(flowBootstrapPhaseFailure(
      "provider_resolution",
      undefined,
      "flow_bootstrap.invalid_input" as any
    ).diagnostic).toEqual({
      code: "flow_bootstrap.provider_resolution_failed",
      stage: "provider_resolution",
      retryable: false,
      providerInvocation: "not_attempted",
      providerResponse: "not_received"
    });
  });
});
