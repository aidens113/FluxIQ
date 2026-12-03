// @fluxiq-test-group real-sql
// t434: a required command that provably never left -- nothing was claimed for
// it, and the ledger claims before any send -- is withdrawn: it no longer holds
// the run, it can never be claimed (so never sent) afterwards, and a stop said
// over it before a claim withdraws it instead of latching the run as uncertain.
// A claimed command is never withdrawn; its outcome stays the ledger's.
//
// The root session is the one a held FluxNode run keeps (`../../fluxnode/tests/harness/fluxnode-harness.ts`).

import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientGatewayCommandLedgerController as Rules, ClientGatewayCommandOutcome as Outcome, ClientGatewayCommandContext } from "../../../../../client-gateway/service/command-ledger/index.ts";
import type { AutomationStudioProjectDatabasePool } from "../../../../persistence/automation/project/index.ts";
import { ClientGatewayCommandUnsentRefusal as Unsent } from "../../../../../client-gateway/service/command-ledger/index.ts";
import { AutomationStudioCommandRunController as Controller, type AutomationStudioCommandRunScope, type AutomationStudioCommandExecutorOwner, type AutomationStudioCommandEffectProvenance } from "../index.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

type Harness = { controller: Controller; scope: AutomationStudioCommandRunScope; issue(ordinal: number, attemptId?: string): Promise<ClientGatewayCommandContext> };

async function fixture(operation: (h: Harness) => Promise<void>): Promise<void> {
  const lane = await fluxNodeHarness(cleanups);
  const held = await lane.hold();
  const pool = (lane.service as unknown as { projectDatabasePool: AutomationStudioProjectDatabasePool }).projectDatabasePool;
  const facts = new WeakMap<object, AutomationStudioCommandEffectProvenance>();
  const executorOwner: AutomationStudioCommandExecutorOwner = { inspectEffect: (capability) => facts.get(capability) ?? null, authorizeHandling: () => null };
  const controller = new Controller({ pool, executorOwner, getRuntimeSession: (projectId, runId) => lane.service.getRuntimeSession(projectId, runId) });
  try {
    const session = await held.session();
    const scope = await controller.open({ projectId: held.projectId, runId: session.runId, rootFlowId: session.flowId });
    const issue = async (ordinal: number, attemptId = "synthetic.attempt.1") => {
      const capability = Object.freeze({});
      facts.set(capability, { scope, consumer: Object.freeze({}), nodeId: "synthetic.node", executingFlowId: "flow.1", executingFlowDigest: Rules.digest({ synthetic: "flow" }), invocationId: "synthetic.invocation", attemptId, effectOrdinal: ordinal });
      return await controller.issueEffect(scope, capability);
    };
    await operation({ controller, scope, issue });
  } finally {
    await controller.close();
    await held.cancel();
  }
}

function claimFor(context: ClientGatewayCommandContext) {
  const owner = ClientGatewayCommandContext.owner(context);
  const binding = { projectId: owner.projectId, runId: owner.runId, flowId: owner.flowId, invocationId: owner.invocationId, attemptId: owner.attemptId, effectOrdinal: owner.effectOrdinal };
  return { binding: { schemaVersion: "gateway_command.v1" as const, ...binding, commandId: Rules.commandId(binding), clientId: "synthetic.client", sessionId: "synthetic.session" }, requestDigest: Rules.digest({ items: ["synthetic"] }) };
}

describe("withdrawing a required command that never left", () => {
  it("verified post-claim refusal withdraws only that effect, retains terminal replay and admits a fresh attempt", async () => fixture(async (h) => {
    const context = await h.issue(0), claim = claimFor(context);
    const lease = await h.controller.resolve(context);
    expect((await lease.ledger.claim(claim)).sendAllowed).toBe(true);
    expect(h.controller.withdraw(context)).toBe(false);
    const proof = Unsent.create(claim, "host_lease.stale");
    expect(await lease.ledger.refuseUnsent!(claim, proof)).toMatchObject({ state: "refused_unsent", receipt: null, unknownReason: null });
    expect(h.controller.withdraw(context)).toBe(true);
    expect(h.controller.withdraw(context)).toBe(true);
    expect(h.controller.receipted(context)).toBe(false);
    await h.controller.checkpoint(h.scope);
    expect(await lease.ledger.claim(claim)).toMatchObject({ sendAllowed: false, record: { state: "refused_unsent" } });
    const retry = await h.issue(0, "synthetic.attempt.2"), retried = await h.controller.resolve(retry);
    expect(await retried.ledger.claim(claimFor(retry))).toMatchObject({ sendAllowed: true });
  }));

  it("frees the run for a new attempt and refuses any later claim, so it can never be sent", async () => fixture(async (h) => {
    const context = await h.issue(0);
    expect(h.controller.withdraw(context)).toBe(true);
    await h.controller.checkpoint(h.scope);
    const lease = await h.controller.resolve(context);
    await expect(lease.ledger.claim(claimFor(context))).rejects.toThrow("command_run.effect_withdrawn");
    expect(h.controller.receipted(context)).toBe(false);
    // The retry issues the act again under a new attempt, and it may be claimed.
    const retry = await h.issue(0, "synthetic.attempt.2");
    const retried = await h.controller.resolve(retry);
    await expect(retried.ledger.claim(claimFor(retry))).resolves.toMatchObject({ sendAllowed: true });
  }));

  it("withdraws on a stop said before any claim instead of latching the run as uncertain", async () => fixture(async (h) => {
    const context = await h.issue(0);
    await Outcome.stop(context, "runtime.missing_target");
    await h.controller.checkpoint(h.scope);
    expect(h.controller.withdraw(context)).toBe(true);
  }));

  it("never withdraws a claimed command: a stop over it latches the run", async () => fixture(async (h) => {
    const context = await h.issue(0);
    const lease = await h.controller.resolve(context);
    await expect(lease.ledger.claim(claimFor(context))).resolves.toMatchObject({ sendAllowed: true });
    expect(h.controller.withdraw(context)).toBe(false);
    await Outcome.stop(context, "runtime.timeout");
    await expect(h.controller.checkpoint(h.scope)).rejects.toThrow("command_run.outcome_unknown");
  }));
});
