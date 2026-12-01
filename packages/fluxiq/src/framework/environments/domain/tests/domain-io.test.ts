// The environment's IO streams never carry an environment node's secret value:
// a recorded act is read by the environment's own mapper only after the value
// is dropped, so not even a mapper that copies it can pass it on. A made-up
// locker panel; synthetic values only.
import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId, z, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { IoEnvelope } from "../../../../io/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient } from "../../tests/fake-client.ts";
import { EnvironmentViewStore } from "../../views/index.ts";
import { environmentDomainIo } from "../index.ts";

const SECRET = "synthetic-secret-2290";

const lockers = defineEnvironment({
  id: "lockers",
  title: "Locker panel",
  runtime: "lockers",
  attributes: { label: { weight: 10, showToModel: true }, code: {} },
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
