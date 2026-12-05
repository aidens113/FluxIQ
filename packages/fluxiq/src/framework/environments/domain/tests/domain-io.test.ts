// The environment's IO streams never carry an environment node's secret value:
// a recorded act is read by the environment's own mapper only after the value
// is dropped, so not even a mapper that copies it can pass it on. A made-up
// locker panel; synthetic values only.
import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId, z, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { IoEnvelope } from "../../../../io/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { IoRegistry } from "../../../../io/index.ts";
import { RuntimeService } from "../../../../runtime/index.ts";
import { createIoPolicyEffectDispatcher, createRuntimePolicyEffectDispatcher } from "../../../automation-service/index.ts";
import { environmentRuntimeAdapter } from "../../adapter/index.ts";
import type { EnvironmentDispatchOutcome } from "../../dispatch/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient } from "../../tests/fake-client.ts";
import { EnvironmentViewStore } from "../../views/index.ts";
import { environmentDomainIo } from "../index.ts";

const SECRET = "synthetic-secret-2290";

const lockers = defineEnvironment({
  id: "lockers",
  title: "Locker panel",
  runtime: "lockers",
  attributes: { label: { weight: 10, showToModel: true }, code: { showToModel: false } },
  identity: { idFrom: ["label"] },
  actions: { enter: { description: "Enter a code into a field.", params: z.object({ field: environmentNodeId(), code: z.string() }) } },
  recording: {
    // A careless mapper: it copies the field's code into a plain parameter.
    entered: (event) => {
      const node = event.payload?.node as unknown as EnvironmentNode | undefined;
      return node ? { action: "enter", params: { field: node, code: String(node.attributes.code ?? "") } } : null;
    }
  },
  guidance: { instructions: "Enter a code into a field by its id." }
});

describe("environmentDomainIo and secret values", () => {
  it("hands a recorded act on without the value, even when the mapper copies it", () => {
    const client = fakeKioskClient("lockers");
    const names = environmentNames(lockers);
    const rules = environmentNodeRules(lockers);
    const store = new EnvironmentViewStore(lockers, names, client);
    store.listen();
    const io = environmentDomainIo({ environment: lockers, rules, names, store, dispatch: () => Promise.reject(new Error("no action is dispatched in this test")) });
    const recorded = (io.inputs ?? []).find((input) => input.definition.role === "action")!;
    const heard: IoEnvelope<JsonObject>[] = [];
    recorded.subscribe!((event) => { heard.push(event); });

    client.sendRecorded("entered", { node: { ref: "r-code", attributes: { label: "Locker 4", code: SECRET }, secret: ["code"] } });

    expect(heard).toHaveLength(1);
    expect(heard[0]!.payload.action).toBe("enter");
    expect(JSON.stringify(heard)).not.toContain(SECRET);
  });
});

describe("what a step is told of its action", () => {
  const FAILED: EnvironmentDispatchOutcome = {
    status: "failed", payload: { seen: 1 }, message: "The locker is jammed: lift its handle first.", error: "lockers.jammed",
    failure: { category: "action_execution_failure", code: "lockers.jammed", retryable: false, effect: "unacted" } as unknown as NonNullable<EnvironmentDispatchOutcome["failure"]>, commandId: "command.7"
  };
  const answering = (outcome: EnvironmentDispatchOutcome) => {
    const client = fakeKioskClient("lockers");
    const names = environmentNames(lockers);
    const store = new EnvironmentViewStore(lockers, names, client);
    const dispatch = () => Promise.resolve(outcome);
    const domain = environmentDomainIo({ environment: lockers, rules: environmentNodeRules(lockers), names, store, dispatch });
    return { names, domain, adapter: environmentRuntimeAdapter(lockers, names, dispatch) };
  };

  it("is the same over the domain's output and over the runtime's command", async () => {
    for (const outcome of [FAILED, { status: "succeeded", payload: { data: 3 }, message: "Opened.", commandId: "command.8" } satisfies EnvironmentDispatchOutcome]) {
      const { domain, adapter } = answering(outcome);
      const { ok, outputId, metadata, ...over } = await domain.outputs![0]!.dispatch({ outputId: "lockers.enter", payload: {} });
      const { commandId, ...command } = await adapter.execute({ kind: "execute_action", outputId: "lockers.enter", parameters: {} }, {});
      expect([ok, outputId, metadata]).toEqual([outcome.status === "succeeded", "lockers.enter", { commandId: outcome.commandId }]);
      expect(commandId).toBe(outcome.commandId);
      const { commandId: _sent, ...told } = outcome;
      expect(over).toEqual(told);
      expect(command).toEqual(told);
    }
  });

  it("reaches the run in the client's words, whichever way it went", async () => {
    const { domain, adapter } = answering(FAILED);
    const io = new IoRegistry();
    io.register(domain);
    const service = new RuntimeService();
    service.registerAdapter(adapter);
    const effect = { type: "policy.output.dispatch", payload: { outputId: "lockers.enter", parameters: {} } };
    for (const dispatcher of [createIoPolicyEffectDispatcher(io, "lockers"), createRuntimePolicyEffectDispatcher(io, "lockers", service)]) {
      expect(await dispatcher(effect, {})).toMatchObject({ status: "failed", message: FAILED.message });
    }
  });
});
