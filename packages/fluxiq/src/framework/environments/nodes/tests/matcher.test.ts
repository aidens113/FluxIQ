import { describe, expect, it } from "vitest";
import { environmentNodeIdentityRecord, environmentNodeRules, environmentViewNodes, scoreEnvironmentNode } from "../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentNodeDefinition, environmentNodeMatcher, environmentNodeRuntime } from "../index.ts";

const rules = environmentNodeRules(kioskEnvironment);
const names = environmentNames(kioskEnvironment);

describe("the environment's native nodes", () => {
  it("score through the identity engine, so Core has one scorer", () => {
    const matcher = environmentNodeMatcher(rules);
    const nodes = environmentViewNodes(paymentScreen());
    const pay = nodes.find((node) => node.attributes.text === "Pay")!;
    const saved = environmentNodeIdentityRecord(rules, pay);
    const candidates = nodes.map((node) => ({ candidateId: node.ref, ...node.attributes }));
    const best = matcher.bestCandidate(saved, candidates);
    expect(best?.candidateId).toBe("r-pay");
    expect(best?.normalizedScore).toBe(scoreEnvironmentNode(rules, saved, pay).normalizedScore);
    expect(matcher.weights).toEqual({ role: 10, text: 24, handle: 26, path: 13, area: 8, pin: 4 });
  });

  it("declare one node per action, a lasting one committing with its class's consequences", () => {
    expect(environmentNodeDefinition(names, "pay", kioskEnvironment.actions.pay)).toMatchObject({
      id: "kiosk.pay",
      actionEffect: { effectClass: "commit", permissionConsequences: ["move_money"] },
      outputAction: { fixedOutputId: "kiosk.pay" },
      parameters: [{ id: "target", valueType: "object", required: true, targetRefresh: true }, { id: "amount", valueType: "number", required: true }]
    });
    expect(environmentNodeDefinition(names, "read", kioskEnvironment.actions.read).actionEffect).toEqual({ effectClass: "observe" });
  });

  it("run a saved step as a dispatch of its own output with its saved parameters", async () => {
    const runtime = environmentNodeRuntime(kioskEnvironment, rules, names);
    expect(runtime.listDefinitions().map((definition) => definition.id)).toEqual(["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"]);
    expect(runtime.listRecordingMappers("kiosk").map((mapper) => mapper.definition.id)).toEqual(["kiosk.recording"]);
    const target = { attributes: { role: "button", text: "Pay" } };
    const ran = await runtime.execute({ id: "step.1", definitionId: "kiosk.tap", parameterValues: { target } }, {});
    expect(ran?.result).toMatchObject({ status: "success", effects: [{ type: "policy.output.dispatch", payload: { outputId: "kiosk.tap", parameters: { target } } }] });
  });
});
