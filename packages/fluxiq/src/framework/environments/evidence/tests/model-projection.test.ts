// The kiosk's projection of model text (`projectForModel`): a saved identity
// record, or a node, reaching a request from anywhere but a rendered view keeps
// only the attributes the kiosk shows. The chain the projection closes is Core's
// own: a saved Flow's step read back into a draft (`automationStudioFlowDraftSeedFromFlow`),
// and the draft rendered as the model's `core.flow_draft` entry.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioFlowDraftEntry } from "../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioFlowDraftSeedFromFlow, automationStudioLlmResolverWithDomainInstructions, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";

const DECLARED = "mark-declared-31";
const UNDECLARED = "mark-undeclared-62";
const SECRET = "mark-secret-93";
const MARKS = [DECLARED, UNDECLARED, SECRET];

/** What a saved kiosk step keeps of its target: shown `role` and `text`, and values the kiosk never shows. */
const RECORD = { attributes: { role: "button", text: "Pay", handle: `pay-${DECLARED}`, path: "screen/actions/pay", accountNo: UNDECLARED } };

function binding() {
  const context = kioskContext();
  return environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
}

const project = (value: JsonObject): JsonObject => binding().projectForModel!(value);
const marksIn = (value: unknown): string[] => MARKS.filter((mark) => JSON.stringify(value).includes(mark));

describe("the kiosk's projection of what a model reads", () => {
  it("reads a saved Flow back into the draft, and the draft entry the model is sent keeps only shown attributes", () => {
    const seed = automationStudioFlowDraftSeedFromFlow({
      nodes: [{ id: "node.pay", definitionId: "kiosk.pay", parameterValues: { target: RECORD, amount: 18 }, metadata: { declaredConsequences: ["move_money"] } }],
      edges: []
    });
    const entry = automationStudioFlowDraftEntry({ steps: seed.steps })!;
    // Without the projection the seeded step carries the whole record into the entry.
    expect(marksIn(entry.value)).toEqual([DECLARED, UNDECLARED]);
    const sent = project({ evidenceLoop: { evidence: [entry as unknown as JsonObject] } });
    expect(marksIn(sent)).toEqual([]);
    expect(JSON.stringify(sent)).toContain(JSON.stringify({ target: { attributes: { role: "button", text: "Pay" } }, amount: 18 }));
    // The draft itself, which the Flow is assembled from again, still holds the whole record.
    expect(seed.steps[0]!.input.parameters).toEqual({ target: RECORD, amount: 18 });
  });

  it("projects records at any depth, nodes by their own secret list, and tables written inside text", () => {
    const node = { ref: "r-pin", attributes: { role: "field", text: "PIN", value: SECRET, pin: SECRET, accountNo: UNDECLARED }, actions: ["type"], secret: ["value", "pin"] };
    const sent = project({
      trail: [{ step: 1, ranWith: { parameters: { target: RECORD } } }, { node }],
      script: `kiosk.pay target=${JSON.stringify(RECORD)} amount=18`,
      spaced: `{ "attributes" : ${JSON.stringify(RECORD.attributes, null, 2)} }`
    });
    expect(marksIn(sent)).toEqual([]);
    expect(sent.trail).toEqual([{ step: 1, ranWith: { parameters: { target: { attributes: { role: "button", text: "Pay" } } } } }, { node: { ref: "r-pin", attributes: { role: "field", text: "PIN" }, actions: ["type"], secret: ["value", "pin"] } }]);
    expect(sent.script).toBe("kiosk.pay target={\"attributes\":{\"role\":\"button\",\"text\":\"Pay\"}} amount=18");
  });

  it("withholds a table written in text that cannot be read whole, and leaves values that hold none as they were", () => {
    const cut = `target={"attributes":{"role":"button","handle":"pay-${DECLARED}"`;
    const sent = project({ cut, plain: "Pay 18 at the kiosk", count: 3, flag: true, none: null, list: ["a", { role: "button" }] });
    expect(marksIn(sent)).toEqual([]);
    expect(sent).toEqual({ cut: "target={\"attributes\":{}", plain: "Pay 18 at the kiosk", count: 3, flag: true, none: null, list: ["a", { role: "button" }] });
  });

  it("is applied to every request on the way to the provider the service resolves for the kiosk's work", async () => {
    const received: AutomationStudioLlmTaskRequest[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "fake", model: "fake-1" },
      runTask: async (request) => {
        received.push(request);
        return { ok: true };
      }
    };
    const resolve = automationStudioLlmResolverWithDomainInstructions(() => provider, binding)!;
    const request = { requestId: "r1", taskKind: "loop_verification", context: { resultSummary: { steps: [{ ranWith: { target: RECORD } }] } } } as unknown as AutomationStudioLlmTaskRequest;
    await (await resolve({}))!.runTask(request);
    expect(marksIn(received[0]!.context)).toEqual([]);
    expect(received[0]!.domainInstructions?.domainId).toBe("kiosk");
    // The caller's own request is left as it was.
    expect(marksIn(request.context)).toEqual([DECLARED, UNDECLARED]);
  });
});
