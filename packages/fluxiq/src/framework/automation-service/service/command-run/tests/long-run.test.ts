// @fluxiq-test-group real-sql
// A long run's commands (t1131 finding 10): no count of them refuses the next, each costs what the first did, what is kept of a
// settled one is no more than its later checks read, and every refusal a short run gives is given after many too.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientGatewayCommandLedgerController as Rules, ClientGatewayCommandContext } from "../../../../../client-gateway/service/command-ledger/index.ts";
import type { AutomationStudioProjectDatabasePool } from "../../../../persistence/automation/project/index.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";
import { AutomationStudioCommandRunController as Controller, type AutomationStudioCommandEffectProvenance, type AutomationStudioCommandExecutorOwner, type AutomationStudioCommandRunScope } from "../index.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** More commands than a run was once allowed. */
const MANY = 4_200;

type Harness = { controller: Controller; scope: AutomationStudioCommandRunScope; issue(ordinal: number, capability?: object, consumer?: object): Promise<ClientGatewayCommandContext> };

async function fixture(operation: (h: Harness) => Promise<void>): Promise<void> {
  const lane = await fluxNodeHarness(cleanups);
  const held = await lane.hold();
  const pool = (lane.service as unknown as { projectDatabasePool: AutomationStudioProjectDatabasePool }).projectDatabasePool;
  const facts = new WeakMap<object, AutomationStudioCommandEffectProvenance>();
  const executorOwner: AutomationStudioCommandExecutorOwner = { inspectEffect: (capability) => facts.get(capability) ?? null, authorizeHandling: () => null };
  const session = await held.session();
  // The stored session, read once: what these cases measure is the controller's own work.
  const stored = await lane.service.getRuntimeSession(held.projectId, session.runId);
  const controller = new Controller({ pool, executorOwner, getRuntimeSession: async () => stored });
  try {
    const scope = await controller.open({ projectId: held.projectId, runId: session.runId, rootFlowId: session.flowId });
    await operation({ controller, scope, issue: async (ordinal, capability = Object.freeze({}), consumer = Object.freeze({})) => {
      facts.set(capability, { scope, consumer, nodeId: "synthetic.node", executingFlowId: "flow.1", executingFlowDigest: Rules.digest({ synthetic: "flow" }), invocationId: "synthetic.invocation", attemptId: "synthetic.attempt.1", effectOrdinal: ordinal });
      return await controller.issueEffect(scope, capability);
    } });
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

describe("a long run's commands", () => {
  it("t1131 finding 10: the command after thousands is issued and claimed as the first was, at the same cost", async () => {
    /** How many commands' owners are read to issue and claim one more, after `earlier` settled. */
    const cost = async (earlier: number): Promise<number> => {
      let reads = 0;
      await fixture(async (h) => {
        for (let ordinal = 0; ordinal < earlier; ordinal += 1) expect(h.controller.withdraw(await h.issue(ordinal))).toBe(true);
        await h.controller.checkpoint(h.scope);
        const owners = vi.spyOn(ClientGatewayCommandContext, "owner");
        const context = await h.issue(earlier);
        const lease = await h.controller.resolve(context);
        expect(await lease.ledger.claim(claimFor(context))).toMatchObject({ sendAllowed: true });
        reads = owners.mock.calls.length;
        owners.mockRestore();
      });
      return reads;
    };
    expect(await cost(MANY)).toBe(await cost(0));
  });

  it("t1131 finding 10: after thousands settled, a withdrawn command is still never claimed, an unsettled one still blocks, and a duplicate is still refused", async () => fixture(async (h) => {
    const capability = Object.freeze({});
    const early = await h.issue(0, capability);
    expect(h.controller.withdraw(early)).toBe(true);
    for (let ordinal = 1; ordinal < MANY; ordinal += 1) expect(h.controller.withdraw(await h.issue(ordinal))).toBe(true);
    const lease = await h.controller.resolve(early);
    await expect(lease.ledger.claim(claimFor(early))).rejects.toThrow("command_run.effect_withdrawn");
    await h.controller.checkpoint(h.scope);

    const next = await h.issue(MANY);
    const claiming = await h.controller.resolve(next);
    expect(await claiming.ledger.claim(claimFor(next))).toMatchObject({ sendAllowed: true });
    expect(h.controller.receipted(next)).toBe(false);
    await expect(h.controller.checkpoint(h.scope)).rejects.toThrow("command_run.consumption_unsupported");
  }));

  it.each(["key", "capability"])("t1131 finding 10: a %s a long run already issued under is refused, however long ago", async (kind) => fixture(async (h) => {
    const capability = Object.freeze({});
    h.controller.withdraw(await h.issue(0, capability));
    for (let ordinal = 1; ordinal < 1_000; ordinal += 1) h.controller.withdraw(await h.issue(ordinal));
    await expect(kind === "key" ? h.issue(0) : h.issue(5_000, capability)).rejects.toThrow("command_run.duplicate_effect");
  }));

  it("t1131 finding 10: a settled command keeps nothing of the attempt that issued it", async () => fixture(async (h) => {
    const held: WeakRef<object>[] = [];
    const settle = async (ordinal: number) => {
      const consumer = Object.freeze({ snapshot: "large" });
      held.push(new WeakRef(consumer));
      h.controller.withdraw(await h.issue(ordinal, Object.freeze({}), consumer));
    };
    for (let ordinal = 0; ordinal < 20; ordinal += 1) await settle(ordinal);
    await h.controller.checkpoint(h.scope);
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    await vi.waitFor(() => {
      collect();
      expect(held.filter((ref) => ref.deref() !== undefined).length).toBeLessThanOrEqual(1);
    }, { timeout: 10_000, interval: 20 });
  }));
});
