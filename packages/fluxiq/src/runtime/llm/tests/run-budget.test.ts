import { describe, expect, it } from "vitest";
import { AutomationStudioLlmRunBudgetLedger } from "../run-budget.ts";
/** The 250-call backstop the run budget once held a run to (gone since t1056). */
const AUTOMATION_STUDIO_LLM_RUN_CALL_BACKSTOP = 250;

describe("Automation Studio LLM run budget ledger", () => {
  it("bounds new holds in nested cost windows without charging unrelated old holds, and closes idempotently", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 0.1 });
    const reserve = (requestId: string, cost: number) => ledger.reserve({ runId: "run.window", requestId, estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: cost });
    const old = reserve("old", 0.02);
    const outer = ledger.openCostWindow("run.window", 0.03);
    const patch = reserve("patch", 0.02);
    expect(old.ok && outer.ok && patch.ok).toBe(true);
    expect(reserve("oversubscribed", 0.02)).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_cost_limit" } });
    if (patch.ok) patch.lease.release();
    const inner = ledger.openCostWindow("run.window", 0.01);
    expect(reserve("nested", 0.02).ok).toBe(false);
    if (inner.ok) {
      inner.close();
      inner.close();
    }
    const actual = reserve("actual", 0.02);
    expect(actual.ok).toBe(true);
    if (actual.ok) actual.lease.complete({ inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0.025 });
    expect(ledger.snapshot("run.window")).toMatchObject({ calls: 1, budgetBreaches: 1, pendingCalls: 1 });
    expect(reserve("window_spent", 0.01).ok).toBe(false);
    if (outer.ok) {
      outer.close();
      outer.close();
    }
    expect(reserve("after_close", 0.01).ok).toBe(true);
  });

  it("restores .06 globally then grants .04 of NEW repair cost without double subtraction", () => {
    const limits = { maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 0.1 };
    const source = new AutomationStudioLlmRunBudgetLedger(limits);
    const paid = source.reserve({ runId: "run.restore", requestId: "prior", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.06 });
    if (paid.ok) paid.lease.complete({ inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0.06 });
    const before = { costAccounting: source.snapshot("run.restore"), providerCalls: source.callRecords("run.restore").calls, providerCallsOmitted: 0 };
    const ledger = new AutomationStudioLlmRunBudgetLedger(limits);
    expect(ledger.restore("run.restore", before)).toBe(true);
    expect(ledger.openCostWindow("run.restore", 0.04).ok).toBe(true);
    const next = ledger.reserve({ runId: "run.restore", requestId: "new", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.04 });
    expect(next.ok).toBe(true);
    if (next.ok) next.lease.complete({ inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0.04 });
    const after = { costAccounting: ledger.snapshot("run.restore"), providerCalls: ledger.callRecords("run.restore").calls, providerCallsOmitted: 0 };
    expect(AutomationStudioLlmRunBudgetLedger.receiptChange(before, after)).toMatchObject({ calls: 1, costUsd: expect.closeTo(0.04) });
    const reorder = (value: unknown): unknown => Array.isArray(value) ? value.map(reorder) : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reorder(entry)])) : value;
    expect(AutomationStudioLlmRunBudgetLedger.receiptChange(reorder(before), reorder(after))).toMatchObject({ calls: 1, costUsd: expect.closeTo(0.04) });
    const altered = structuredClone(before);
    altered.providerCalls[0]!.model = "different-model";
    expect(AutomationStudioLlmRunBudgetLedger.receiptChange(altered, after)).toBeUndefined();
    expect(AutomationStudioLlmRunBudgetLedger.receiptChange(before, { ...after, costAccounting: { ...after.costAccounting, pendingCalls: 1 } })).toBeUndefined();
  });

  // t1146: a reservation that named no worst case held the run cost ceiling ($0.25), whatever the run's purse, so a
  // run of $0.10 could reserve nothing. It holds what its own run's purse allows.
  it("holds a reservation that names no worst case at its own run's purse, never a constant", () => {
    const small = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 0.1 });
    const first = small.reserve({ runId: "run.small", requestId: "whole", estimatedInputTokens: 1, maxOutputTokens: 1 });
    expect(first.ok).toBe(true);
    expect(small.reserve({ runId: "run.small", requestId: "more", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.001 }).ok).toBe(false);
    const large = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 1 });
    expect(large.reserve({ runId: "run.large", requestId: "whole", estimatedInputTokens: 1, maxOutputTokens: 1 }).ok).toBe(true);
    expect(large.reserve({ runId: "run.large", requestId: "more", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.001 }).ok).toBe(false);
  });

  it("refuses invalid window limits and makes a zero window refuse every new hold", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 0.25 });
    for (const limit of [NaN, Infinity, -1]) expect(ledger.openCostWindow("run.window", limit).ok).toBe(false);
    expect(ledger.openCostWindow("run.window", 0).ok).toBe(true);
    expect(ledger.reserve({ runId: "run.window", requestId: "zero", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.001 }).ok).toBe(false);
    const globallyBound = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 0.1 });
    expect(globallyBound.openCostWindow("run.large_window", 20).ok).toBe(true);
    expect(globallyBound.reserve({ runId: "run.large_window", requestId: "allowed", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.05 }).ok).toBe(true);
    expect(globallyBound.reserve({ runId: "run.large_window", requestId: "globally_refused", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.06 }).ok).toBe(false);
  });

  it("restores only internally consistent settled receipts and retains reserved charge provenance", () => {
    const limits = { maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 0.1 };
    const source = new AutomationStudioLlmRunBudgetLedger(limits);
    const hold = source.reserve({ runId: "run.restore", requestId: "request.unknown_usage", estimatedInputTokens: 10, maxOutputTokens: 20, maxEstimatedCostUsd: 0.01, allowance: "exploration" });
    if (hold.ok) hold.lease.complete();
    const receipt = { costAccounting: source.snapshot("run.restore"), providerCalls: source.callRecords("run.restore").calls, providerCallsOmitted: 0 };
    const restored = new AutomationStudioLlmRunBudgetLedger(limits);
    expect(restored.restore("run.restore", receipt)).toBe(true);
    expect(restored.snapshot("run.restore")).toEqual(receipt.costAccounting);
    expect(restored.callRecords("run.restore").calls).toEqual(receipt.providerCalls);
    expect(restored.callRecords("run.restore").calls[0]?.charged).toMatchObject({ tokens: "reserved", cost: "reserved" });
    expect(restored.restore("run.restore", receipt)).toBe(false);
    for (const mutate of [
      (value: typeof receipt) => { value.costAccounting.estimatedCostUsd = 0; },
      (value: typeof receipt) => { value.providerCalls[0]!.charged.tokens = "reported"; },
      (value: typeof receipt) => { value.providerCalls[0]!.sequence = 2; },
      (value: typeof receipt) => { value.providerCalls.push(structuredClone(value.providerCalls[0]!));
        value.costAccounting.calls = 2; },
      (value: typeof receipt) => { value.costAccounting.pendingCalls = 1; },
      (value: typeof receipt) => { value.providerCallsOmitted = 1; }
    ]) {
      const malformed = structuredClone(receipt);
      mutate(malformed);
      const ledger = new AutomationStudioLlmRunBudgetLedger(limits);
      expect(ledger.restore("run.restore", malformed)).toBe(false);
      expect(ledger.snapshot("run.restore").calls).toBe(0);
    }
    const zero = new AutomationStudioLlmRunBudgetLedger(limits);
    expect(zero.restore("run.zero", { costAccounting: zero.snapshot("run.zero"), providerCalls: [], providerCallsOmitted: 0 })).toBe(true);
    for (const extra of [
      { ...receipt, providerCalls: [{ ...receipt.providerCalls[0], privateField: "synthetic-private-marker" }] },
      { ...receipt, providerCalls: [{ ...receipt.providerCalls[0], charged: { ...receipt.providerCalls[0]!.charged, privateField: "synthetic-private-marker" } }] }
    ]) expect(new AutomationStudioLlmRunBudgetLedger(limits).restore("run.restore", extra)).toBe(false);
  });

  it("atomically reserves calls and worst-case output, then releases unused capacity on completion", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1000, maxOutputTokensPerRun: 400, maxEstimatedCostUsdPerRun: 0.25 });
    const diagnosis = ledger.reserve({ runId: "run.one", requestId: "request.diagnosis", estimatedInputTokens: 200, maxOutputTokens: 200, maxEstimatedCostUsd: 0.1 });
    expect(diagnosis.ok).toBe(true);
    expect(ledger.reserve({ runId: "run.one", requestId: "request.concurrent", estimatedInputTokens: 200, maxOutputTokens: 250, maxEstimatedCostUsd: 0.1 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_output_limit" } });
    if (diagnosis.ok) diagnosis.lease.complete({ inputTokens: 100, outputTokens: 25, totalTokens: 125 });

    const patch = ledger.reserve({ runId: "run.one", requestId: "request.patch", estimatedInputTokens: 200, maxOutputTokens: 250, maxEstimatedCostUsd: 0.1 });
    expect(patch.ok).toBe(true);
    if (patch.ok) patch.lease.complete({ inputTokens: 120, outputTokens: 40, totalTokens: 160 });
    expect(ledger.snapshot("run.one")).toEqual({ calls: 2, explorationCalls: 0, inputTokens: 220, outputTokens: 65, totalTokens: 285, estimatedCostUsd: 0.2, budgetBreaches: 0, pendingCalls: 0 });
  });

  it("rejects duplicate IDs and exhausted total budgets, and no declared call count refuses (t1056)", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 300, maxOutputTokensPerRun: 200, maxEstimatedCostUsdPerRun: 0.25 });
    const first = ledger.reserve({ runId: "run.one", requestId: "request.one", estimatedInputTokens: 100, maxOutputTokens: 100 });
    expect(first.ok).toBe(true);
    expect(ledger.reserve({ runId: "run.one", requestId: "request.one", estimatedInputTokens: 1, maxOutputTokens: 1 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.duplicate_request" } });
    if (first.ok) first.lease.complete();
    // A declared count of one call is read no more: the second call is admitted, because tokens and money allow it.
    const roomy = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 300, maxOutputTokensPerRun: 200, maxEstimatedCostUsdPerRun: 1 });
    const once = roomy.reserve({ runId: "run.one", requestId: "request.one", estimatedInputTokens: 10, maxOutputTokens: 10, maxEstimatedCostUsd: 0.01 });
    if (once.ok) once.lease.complete({ inputTokens: 10, outputTokens: 10, totalTokens: 20, estimatedCostUsd: 0.01 });
    expect(roomy.reserve({ runId: "run.one", requestId: "request.two", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.01 })).toMatchObject({ ok: true });

    const total = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 100, maxOutputTokensPerRun: 100, maxEstimatedCostUsdPerRun: 0.25 });
    expect(total.reserve({ runId: "run.two", requestId: "request.large", estimatedInputTokens: 75, maxOutputTokens: 50 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_total_limit" } });
  });

  // Studio's limits type has no call count, but an object built elsewhere -- a resolver's, spread in -- can still carry
  // one. The ledger drops it, so no count of calls ends a run however it arrives (t1056).
  it("drops a call count that arrives through an untyped spread: a third call past a declared two is admitted", () => {
    const declared = { maxCallsPerRun: 2, maxTotalTokensPerRun: 1_000, maxOutputTokensPerRun: 500, maxEstimatedCostUsdPerRun: 1 };
    const ledger = new AutomationStudioLlmRunBudgetLedger(declared);
    for (const requestId of ["request.one", "request.two", "request.three"]) {
      const call = ledger.reserve({ runId: "run.declared", requestId, estimatedInputTokens: 10, maxOutputTokens: 10, maxEstimatedCostUsd: 0.01 });
      expect(call).toMatchObject({ ok: true });
      if (call.ok) call.lease.complete({ inputTokens: 10, outputTokens: 10, totalTokens: 20, estimatedCostUsd: 0.01 });
    }
    expect(ledger.snapshot("run.declared")).toMatchObject({ calls: 3, budgetBreaches: 0 });
  });

  it("rejects invalid identifiers/numbers and charges invalid usage at the reservation", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 500, maxOutputTokensPerRun: 200, maxEstimatedCostUsdPerRun: 0.25 });
    expect(ledger.reserve({ runId: "", requestId: "request.one", estimatedInputTokens: -1, maxOutputTokens: 1 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.invalid_reservation" } });
    const lease = ledger.reserve({ runId: "run.safe", requestId: "request.safe", estimatedInputTokens: 100, maxOutputTokens: 100 });
    expect(lease.ok).toBe(true);
    if (lease.ok) lease.lease.complete({ inputTokens: 1, outputTokens: 1, totalTokens: 99 });
    expect(ledger.snapshot("run.safe")).toMatchObject({ inputTokens: 100, outputTokens: 100, totalTokens: 200, pendingCalls: 0 });
  });

  it("atomically blocks cost oversubscription and retains unknown-call cost", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 500, maxOutputTokensPerRun: 200, maxEstimatedCostUsdPerRun: 0.25 });
    const first = ledger.reserve({ runId: "run.cost", requestId: "request.cost.one", estimatedInputTokens: 50, maxOutputTokens: 50, maxEstimatedCostUsd: 0.2 });
    expect(first.ok).toBe(true);
    expect(ledger.reserve({ runId: "run.cost", requestId: "request.cost.two", estimatedInputTokens: 10, maxOutputTokens: 10, maxEstimatedCostUsd: 0.1 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_cost_limit" } });
    if (first.ok) first.lease.complete();
    expect(ledger.snapshot("run.cost").estimatedCostUsd).toBe(0.2);
  });

  // The decision this replaced: a run used to be bounded by a small call count
  // -- two for the diagnosis and the patch -- and an exploration was refused
  // before it looked at anything. A run is now bounded by tokens and money, and
  // a run whose calls come in under budget keeps going.
  it("lets a run make far more calls than the old limits when tokens and money allow", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 144_000, maxOutputTokensPerRun: 48_000, maxEstimatedCostUsdPerRun: 0.25 });
    for (let index = 0; index < 40; index += 1) {
      const lease = ledger.reserve({ runId: "run.long", requestId: `request.${index}`, estimatedInputTokens: 8_000, maxOutputTokens: 2_000, maxEstimatedCostUsd: 0.25 / 24, allowance: index % 2 ? "exploration" : "run" });
      expect(lease).toMatchObject({ ok: true });
      if (lease.ok) lease.lease.complete({ inputTokens: 1_200, outputTokens: 200, totalTokens: 1_400, estimatedCostUsd: 0.002 });
    }

    expect(ledger.snapshot("run.long")).toMatchObject({ calls: 40, explorationCalls: 20, totalTokens: 56_000, pendingCalls: 0 });
  });

  // Exploration is a label on the receipt now, not a second allowance. It is
  // counted inside `calls`, and it draws on the one backstop like everything
  // else, so there is no longer a number that bounds only one kind of call.
  it("counts exploration calls on the receipt, and no call count refuses the next one (t1056)", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 10_000, maxOutputTokensPerRun: 10_000, maxEstimatedCostUsdPerRun: 1 });
    for (const [requestId, allowance] of [["request.diagnosis", "run"], ["request.explore", "exploration"], ["request.patch", "run"]] as const) {
      const lease = ledger.reserve({ runId: "run.label", requestId, estimatedInputTokens: 100, maxOutputTokens: 100, maxEstimatedCostUsd: 0.1, allowance });
      expect(lease.ok).toBe(true);
      if (lease.ok) lease.lease.complete({ inputTokens: 10, outputTokens: 10, totalTokens: 20 });
    }

    expect(ledger.snapshot("run.label")).toMatchObject({ calls: 3, explorationCalls: 1 });
    expect(ledger.reserve({ runId: "run.label", requestId: "request.more", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.1, allowance: "exploration" }))
      .toMatchObject({ ok: true });
  });

  // The backstop is still there for the one case the real guards cannot catch:
  // calls that cost nothing and use no tokens, forever.
  // There is no call-count backstop any more (t1056): it ended cheap recoveries before their money did. Calls that cost
  // and use something are ended by the purse; calls that report nothing are a provider failure, classified where the
  // reply is read, not counted here.
  it("admits calls far past the old backstop while money and tokens allow", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 10_000_000, maxOutputTokensPerRun: 10_000_000, maxEstimatedCostUsdPerRun: 10 });
    let admitted = 0;
    for (let index = 0; index < AUTOMATION_STUDIO_LLM_RUN_CALL_BACKSTOP * 2; index += 1) {
      const lease = ledger.reserve({ runId: "run.cheap", requestId: `request.${index}`, estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.000_001 });
      expect(lease).toMatchObject({ ok: true });
      if (!lease.ok) break;
      admitted += 1;
      lease.lease.complete({ inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0.000_001 });
    }

    expect(admitted).toBe(AUTOMATION_STUDIO_LLM_RUN_CALL_BACKSTOP * 2);
    expect(ledger.snapshot("run.cheap").calls).toBe(AUTOMATION_STUDIO_LLM_RUN_CALL_BACKSTOP * 2);
  });

  // With calls out of the way, money and tokens are what end a run -- and they
  // still end it, on their own codes, with the backstop nowhere near.
  it("still stops a run at its token or cost ceiling, whatever the call count", () => {
    const tokens = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 300, maxOutputTokensPerRun: 300, maxEstimatedCostUsdPerRun: 1 });
    const first = tokens.reserve({ runId: "run.global", requestId: "request.one", estimatedInputTokens: 150, maxOutputTokens: 100, allowance: "exploration", maxEstimatedCostUsd: 0.1 });
    expect(first.ok).toBe(true);
    if (first.ok) first.lease.complete();
    expect(tokens.reserve({ runId: "run.global", requestId: "request.two", estimatedInputTokens: 150, maxOutputTokens: 100, allowance: "exploration", maxEstimatedCostUsd: 0.1 }))
      .toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_total_limit" } });

    const cost = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 10_000_000, maxOutputTokensPerRun: 10_000_000, maxEstimatedCostUsdPerRun: 0.255 });
    let paid = 0;
    for (let index = 0; index < 100; index += 1) {
      const lease = cost.reserve({ runId: "run.purse", requestId: `request.${index}`, estimatedInputTokens: 10, maxOutputTokens: 10, maxEstimatedCostUsd: 0.02 });
      if (!lease.ok) {
        expect(lease.diagnostic.code).toBe("llm_budget.run_cost_limit");
        break;
      }
      paid += 1;
      lease.lease.complete({ inputTokens: 5, outputTokens: 5, totalTokens: 10, estimatedCostUsd: 0.01 });
    }
    // Each call reserves two cents and spends one, so the twenty-fifth
    // reservation is the first that would overrun a 25.5-cent purse. The run
    // stops there, on money.
    expect(paid).toBe(24);
    expect(cost.snapshot("run.purse").estimatedCostUsd).toBeLessThanOrEqual(0.255);
  });

  it("charges valid actual overages instead of under-accounting them", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 100, maxOutputTokensPerRun: 50, maxEstimatedCostUsdPerRun: 0.1 });
    const reserved = ledger.reserve({ runId: "run.overage", requestId: "request.overage", estimatedInputTokens: 50, maxOutputTokens: 50, maxEstimatedCostUsd: 0.1 });
    expect(reserved.ok).toBe(true);
    if (reserved.ok) reserved.lease.complete({ inputTokens: 80, outputTokens: 60, totalTokens: 140, estimatedCostUsd: 0.2 });
    expect(ledger.snapshot("run.overage")).toMatchObject({ inputTokens: 80, outputTokens: 60, totalTokens: 140, estimatedCostUsd: 0.2, budgetBreaches: 1 });
  });

  // A hold is a reservation no call spends. While it is held, every other
  // reservation is refused as if it were a call in flight; released, it leaves
  // no trace on the receipt, and a lease settles only once.
  it("holds a reservation that other calls cannot spend, and releases it without charging anything", () => {
    const ledger = new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 1_000, maxOutputTokensPerRun: 1_000, maxEstimatedCostUsdPerRun: 0.2 });
    const hold = ledger.reserve({ runId: "run.hold", requestId: "recovery.patch-reserve", estimatedInputTokens: 400, maxOutputTokens: 100, maxEstimatedCostUsd: 0.1 });
    expect(hold.ok).toBe(true);
    if (!hold.ok) return;
    expect(ledger.snapshot("run.hold")).toMatchObject({ calls: 0, pendingCalls: 1 });
    // Tokens and money are each held; a call count is not (t1056).
    expect(ledger.reserve({ runId: "run.hold", requestId: "request.tokens", estimatedInputTokens: 450, maxOutputTokens: 100, maxEstimatedCostUsd: 0.05 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_total_limit" } });
    expect(ledger.reserve({ runId: "run.hold", requestId: "request.money", estimatedInputTokens: 10, maxOutputTokens: 10, maxEstimatedCostUsd: 0.11 })).toMatchObject({ ok: false, diagnostic: { code: "llm_budget.run_cost_limit" } });
    const explore = ledger.reserve({ runId: "run.hold", requestId: "request.explore", estimatedInputTokens: 10, maxOutputTokens: 10, maxEstimatedCostUsd: 0.05, allowance: "exploration" });
    expect(explore.ok).toBe(true);
    if (explore.ok) explore.lease.complete({ inputTokens: 5, outputTokens: 5, totalTokens: 10, estimatedCostUsd: 0.01 });
    const third = ledger.reserve({ runId: "run.hold", requestId: "request.third", estimatedInputTokens: 1, maxOutputTokens: 1, maxEstimatedCostUsd: 0.01 });
    expect(third).toMatchObject({ ok: true });
    if (third.ok) third.lease.release();

    hold.lease.release();
    hold.lease.release();
    hold.lease.complete({ inputTokens: 400, outputTokens: 100, totalTokens: 500 });
    expect(ledger.snapshot("run.hold")).toEqual({ calls: 1, explorationCalls: 1, inputTokens: 5, outputTokens: 5, totalTokens: 10, estimatedCostUsd: 0.01, budgetBreaches: 0, pendingCalls: 0 });
    // What was held is spendable again, by the call it was held for.
    expect(ledger.reserve({ runId: "run.hold", requestId: "request.patch", estimatedInputTokens: 400, maxOutputTokens: 100, maxEstimatedCostUsd: 0.1 }).ok).toBe(true);
  });
});
