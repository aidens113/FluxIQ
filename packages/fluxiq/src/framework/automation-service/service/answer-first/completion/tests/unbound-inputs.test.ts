// Advisory for declared caller inputs or run secrets not yet bound in kept steps or result processing.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { automationStudioAnswerFirstUnboundInputs, type AutomationStudioAnswerFirstUnboundInputsTarget } from "../unbound-inputs.ts";

const keptStep = (input: JsonObject, ranWith?: JsonObject): AutomationStudioFlowDraftStep => ({
  id: "step.1",
  iteration: 1,
  position: 1,
  actionId: "example.read",
  effect: "mutate",
  disposition: "kept",
  input,
  ...(ranWith ? { ranWith } : {}),
});

function fakeRun(opts: {
  steps?: AutomationStudioFlowDraftStep[];
  callerInputs?: Readonly<Record<string, JsonObject[string]>>;
  processing?: JsonObject | undefined;
}): AutomationStudioAnswerFirstUnboundInputsTarget {
  return {
    steps: opts.steps ?? [],
    input: { caller: opts.callerInputs ? { inputs: opts.callerInputs } : undefined },
    result: {
      processingDeclaration: () =>
        opts.processing === undefined
          ? undefined
          : { version: 1, source: "test", revision: 1, task: { process: opts.processing } },
    },
  };
}

describe("automationStudioAnswerFirstUnboundInputs", () => {
  it("returns undefined when no steps are kept or no inputs/secrets are declared", () => {
    const exploratoryOnly: AutomationStudioFlowDraftStep = {
      id: "step.1",
      iteration: 1,
      position: 1,
      actionId: "example.read",
      effect: "mutate",
      disposition: "exploratory",
      input: { node: "a", parameters: { q: "books" } },
    };
    expect(automationStudioAnswerFirstUnboundInputs(fakeRun({ steps: [exploratoryOnly], callerInputs: { query: "books" } }))).toBeUndefined();
    expect(automationStudioAnswerFirstUnboundInputs(fakeRun({ steps: [keptStep({ node: "a", parameters: { q: "books" } })] }))).toBeUndefined();
  });

  it("reports unbound caller inputs with exact amend_draft bind syntax", () => {
    const run = fakeRun({
      steps: [keptStep({ node: "a", parameters: { query: "books", limit: 10 } })],
      callerInputs: { query: "books", category: "fiction" },
    });
    const advisory = automationStudioAnswerFirstUnboundInputs(run);
    expect(advisory).toMatchObject({ names: ["query", "category"] });
    const note = String(advisory?.note);
    expect(note).toContain("query");
    expect(note).toContain("category");
    expect(note).toContain('"change": "bind"');
    expect(note).toContain('"$input"');
  });

  it("accepts caller inputs bound via {$input}, {$state: {path}}, ranWith, routing, or processing declaration", () => {
    const run = fakeRun({
      steps: [
        keptStep(
          { node: "a", parameters: { query: { $state: { path: "query", fallback: "books" } } } },
          { node: "a", parameters: { page: { $input: "pageNo" } } }
        ),
      ],
      callerInputs: { query: "books", pageNo: 2, category: "fiction" },
      processing: { where: { genre: { $input: "category" } } },
    });
    expect(automationStudioAnswerFirstUnboundInputs(run)).toBeUndefined();
  });

  it("checks run secrets via {$secret} or {$state} and ignores internal pipeline secret keys", async () => {
    const unboundRun = fakeRun({
      steps: [keptStep({ node: "a", parameters: { token: "plain-text" } })],
    });
    const advisory = await runWithAutomationStudioRunSecrets({ apiToken: "secret-1", "pipeline.secret0": "masked" }, () =>
      automationStudioAnswerFirstUnboundInputs(unboundRun)
    );
    expect(advisory).toMatchObject({ names: ["apiToken"] });

    const boundRun = fakeRun({
      steps: [keptStep({ node: "a", parameters: { token: { $secret: "apiToken" } } })],
    });
    const accepted = await runWithAutomationStudioRunSecrets({ apiToken: "secret-1", "pipeline.secret0": "masked" }, () =>
      automationStudioAnswerFirstUnboundInputs(boundRun)
    );
    expect(accepted).toBeUndefined();
  });
});
