// A pinned FluxNode's held changes all wait for the developer (`../pins.ts`).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioService } from "../../../../service.ts";
import type { AutomationStudioAnswerFirstSavedFlow } from "../../../answer-first/task-memory/index.ts";
import { AutomationStudioProjectPaths } from "../../../paths/index.ts";
import type { FluxNodeOwnerFlows, FluxNodeRegisteredSpec } from "../../owner-flows.ts";
import { FluxNodePins } from "../pins.ts";

const MANY = 60;
const REGISTERED = { name: "library.find-loans", specHash: "a".repeat(64), projectId: "project.1", flowId: "flow.1", flowPath: "nodes/library/find-loans", registeredAt: 1 } as FluxNodeRegisteredSpec;

const saved = (at: number): AutomationStudioAnswerFirstSavedFlow => ({
  attemptId: `attempt.${at}`, flowId: "flow.1", steps: [{ position: 1, actionId: "site.press", effect: "mutate", input: { at } }] as unknown as AutomationStudioAnswerFirstSavedFlow["steps"],
  stepsDigest: createHash("sha256").update(String(at)).digest("hex"), label: "confirmed", provenWhole: true, savedAtMs: at, spend: { calls: 0, usd: 0 }
});

describe("the changes a pin holds", () => {
  it("t1131 finding 16: every one waits until the developer pins again, the oldest can still be adopted, and the same steps are one", async () => {
    let said: JsonObject = {};
    const flows = {
      said: async () => structuredClone(said),
      resay: async (_registered: unknown, change: (current: JsonObject) => Promise<{ said?: JsonObject; value: unknown }>) => {
        const changed = await change(structuredClone(said));
        if (changed.said) said = changed.said;
        return changed.value;
      }
    } as unknown as Pick<FluxNodeOwnerFlows, "said" | "resay">;
    const service = { projectPaths: new AutomationStudioProjectPaths(undefined), projects: { ensureProjectStructure: async () => undefined } } as unknown as AutomationStudioService;
    const pins = new FluxNodePins(service, flows, () => 1);
    await pins.learn(REGISTERED, saved(0), undefined);
    expect(await pins.pin(REGISTERED, undefined, 1)).toMatchObject({ record: { flowVersion: 1, proposals: [] } });
    for (let at = 1; at <= MANY; at += 1) {
      await pins.learn(REGISTERED, saved(at), undefined);
      expect(await pins.settleUnpinned(REGISTERED, `fnr-${at}`, "repaired")).toMatchObject({ held: { proposal: { stepsDigest: saved(at).stepsDigest } } });
    }
    await pins.learn(REGISTERED, saved(MANY), undefined);
    await pins.settleUnpinned(REGISTERED, "fnr-again", "repaired");
    const waiting = (await pins.view(REGISTERED)).record!.proposals;
    expect(waiting.map((proposal) => proposal.stepsDigest)).toEqual(Array.from({ length: MANY }, (_, at) => saved(at + 1).stepsDigest));
    expect(await pins.pin(REGISTERED, waiting[0]!.proposalId, 2)).toMatchObject({ record: { flowVersion: 2, stepsDigest: saved(1).stepsDigest, proposals: [] }, adopted: { proposalId: waiting[0]!.proposalId } });
  });
});
