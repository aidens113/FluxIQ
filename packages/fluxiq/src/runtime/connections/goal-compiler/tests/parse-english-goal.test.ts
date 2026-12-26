import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { goalSpecSchema, type ConceptLexiconEntry } from "@fluxiq/contracts/connections";
import {
  createFxkmKbQueryProvider,
  openLayeredModelDatabase
} from "../../../../framework/persistence/automation/connections/model-db/index.ts";
import {
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark
} from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  decideNextSymbolicStep,
  runSymbolicBenchmarkLoop
} from "../../planner/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../planner/tests/shared-l2-pack.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  compilePlainEnglishGoal,
  compilePlainEnglishGoalAsync
} from "../index.ts";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = resolve(
  THIS_DIR,
  "../../../../../../../.fluxiq/models/global-model.fxkm"
);

type PositiveCase = {
  readonly label: string;
  readonly text: string;
  readonly expectedIntent: string;
  readonly expectedKind: "achieve_facts" | "extract_data" | "sequence";
  readonly assert?: (goal: ReturnType<typeof goalSpecSchema.parse>, trace: readonly string[]) => void;
};

const REAL_HUMAN_POSITIVE_CASES: readonly PositiveCase[] = [
  // Dismiss overlay / notice / modal (3 paraphrases)
  {
    label: "dismiss cookie banner",
    text: "dismiss the cookie banner",
    expectedIntent: "dismiss_overlay",
    expectedKind: "achieve_facts"
  },
  {
    label: "close popup modal",
    text: "Please close the popup modal",
    expectedIntent: "dismiss_overlay",
    expectedKind: "achieve_facts"
  },
  {
    label: "hide consent dialog",
    text: "Hide that consent dialog overlay.",
    expectedIntent: "dismiss_overlay",
    expectedKind: "achieve_facts"
  },

  // Search / query (3 paraphrases)
  {
    label: "search unquoted single noun",
    text: "search for Lamp",
    expectedIntent: "search_catalog",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.targetQuery).toBe("Lamp");
    }
  },
  {
    label: "look up quoted phrase",
    text: 'look up "Ceramic Mug"',
    expectedIntent: "search_catalog",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.targetQuery).toBe("Ceramic Mug");
    }
  },
  {
    label: "query with category and price cap",
    text: 'query "desk lamp" in category lighting under €50',
    expectedIntent: "search_catalog",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.targetQuery).toBe("desk lamp");
      expect(goal.inputBindings?.currency).toBe("EUR");
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "category", operator: "eq", value: { kind: "literal", value: "lighting" } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 50 } }
        ])
      );
    }
  },

  // Filter + sort + extract / collect list (5 paraphrases)
  {
    label: "filter in-stock sort price low-high extract products",
    text: "filter to in-stock items, sort by price low to high, and extract all products",
    expectedIntent: "extract_records",
    expectedKind: "extract_data",
    assert: (goal) => {
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "available", operator: "eq", value: { kind: "literal", value: true } }
        ])
      );
      expect(goal.select).toEqual({
        targetVar: "item",
        orderBy: "price",
        direction: "asc"
      });
    }
  },
  {
    label: "read all rows from table",
    text: "read all rows from the table",
    expectedIntent: "extract_records",
    expectedKind: "extract_data",
    assert: (goal) => {
      if (goal.kind === "extract_data") {
        expect(goal.fields).toEqual(["id", "label", "status", "category"]);
      }
    }
  },
  {
    label: "export top 3 highest rated records with explicit fields",
    text: "Export the top 3 highest rated records with fields id, label, and price",
    expectedIntent: "extract_records",
    expectedKind: "extract_data",
    assert: (goal) => {
      if (goal.kind === "extract_data") {
        expect(goal.fields).toEqual(["id", "label", "price"]);
      }
      expect(goal.select).toEqual({
        targetVar: "item",
        orderBy: "rating",
        direction: "desc",
        limit: 3
      });
    }
  },
  {
    label: "list entries sorted descending with ISO date bound",
    text: "list entries after 2026-01-15 sorted by date descending",
    expectedIntent: "extract_records",
    expectedKind: "extract_data",
    assert: (goal) => {
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "date", operator: "gt", value: { kind: "literal", value: "2026-01-15" } }
        ])
      );
    }
  },
  {
    label: "collect rows and triage urgent incidents sequence",
    text: "collect all rows from the directory and flag urgent incidents",
    expectedIntent: "extract_records",
    expectedKind: "sequence",
    assert: (goal) => {
      if (goal.kind === "sequence") {
        expect(goal.steps).toHaveLength(2);
        expect(goal.steps[0]?.kind).toBe("extract_data");
        expect(goal.steps[1]?.kind).toBe("achieve_facts");
      }
    }
  },

  // Constrained selection + add to cart / purchase (8 paraphrases)
  {
    label: "blue ceramic mug under $20 in stock add to cart",
    text: "find a blue ceramic mug under $20 that is in stock and add it to my cart",
    expectedIntent: "add_to_cart",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "available", operator: "eq", value: { kind: "literal", value: true } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 20 } },
          { field: "label", operator: "contains", value: { kind: "literal", value: "blue" } },
          { field: "label", operator: "contains", value: { kind: "literal", value: "ceramic" } },
          { field: "label", operator: "contains", value: { kind: "literal", value: "mug" } }
        ])
      );
      expect(goal.inputBindings?.currency).toBe("USD");
    }
  },
  {
    label: "cheapest in-stock kettle <= 75 USD rating >= 4.0 add Large",
    text: "pick the cheapest in-stock kettle under $75 with rating at least 4.0 and add Large to cart",
    expectedIntent: "add_to_cart",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.select).toEqual({
        targetVar: "item",
        orderBy: "price",
        direction: "asc"
      });
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "available", operator: "eq", value: { kind: "literal", value: true } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 75 } },
          { field: "rating", operator: "gte", value: { kind: "literal", value: 4 } },
          { field: "label", operator: "contains", value: { kind: "literal", value: "kettle" } }
        ])
      );
      expect(goal.inputBindings?.variant).toBe("Large");
    }
  },
  {
    label: "price <= 75 USD and at least 4 stars double negation",
    text: "grab a kettle <= 75 USD with at least 4 stars that is not out of stock and put it in my bag",
    expectedIntent: "add_to_cart",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "available", operator: "eq", value: { kind: "literal", value: true } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 75 } },
          { field: "rating", operator: "gte", value: { kind: "literal", value: 4 } }
        ])
      );
      expect(goal.inputBindings?.currency).toBe("USD");
    }
  },
  {
    label: "between $10 and $50 with quantity 2 and size M",
    text: "buy a ceramic mug between $10 and $50 in size M, quantity 2",
    expectedIntent: "purchase_item",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "price", operator: "gte", value: { kind: "literal", value: 10 } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 50 } },
          { field: "size", operator: "eq", value: { kind: "literal", value: "M" } }
        ])
      );
      expect(goal.inputBindings?.quantity).toBe(2);
    }
  },
  {
    label: "negative safety exclusion preserves forbidLasting and downgrades purchase",
    text: "find the cheapest available mug under $25 and add it to my cart, but do not place the order",
    expectedIntent: "add_to_cart",
    expectedKind: "achieve_facts",
    assert: (goal, trace) => {
      expect(goal.inputBindings?.forbidLasting).toBe(true);
      expect(goal.inputBindings?.forbiddenActions).toContain("confirm_order");
      expect(trace).toEqual(expect.arrayContaining(["safety:forbid=confirm_order"]));
    }
  },
  {
    label: "buy with without placing order exclusion",
    text: "buy the cheapest in-stock flask under €50 without placing the order",
    expectedIntent: "add_to_cart",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.forbidLasting).toBe(true);
      expect(goal.inputBindings?.forbiddenActions).toContain("confirm_order");
      expect(goal.inputBindings?.currency).toBe("EUR");
    }
  },
  {
    label: "purchase cheapest available item with rating >= 4.0",
    text: "Order the cheapest in-stock item at most €50 with rating >= 4.0",
    expectedIntent: "purchase_item",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.select).toEqual({
        targetVar: "item",
        orderBy: "price",
        direction: "asc"
      });
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "available", operator: "eq", value: { kind: "literal", value: true } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 50 } },
          { field: "rating", operator: "gte", value: { kind: "literal", value: 4 } }
        ])
      );
    }
  },
  {
    label: "placeholder template purchase",
    text: "Buy the cheapest available {item} under $30",
    expectedIntent: "purchase_item",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.constraints).toEqual(
        expect.arrayContaining([
          { field: "item", operator: "matches_concept", value: { kind: "variable", name: "item" } }
        ])
      );
    }
  },

  // Form fill & submit (4 paraphrases)
  {
    label: "multi-field form fill accept terms and submit",
    text: "fill in email ada@example.org, name Ada Lovelace, choose plan Team, accept terms, and submit",
    expectedIntent: "submit_form",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.email).toBe("ada@example.org");
      expect(goal.inputBindings?.name).toBe("Ada Lovelace");
      expect(goal.inputBindings?.plan).toBe("Team");
      expect(goal.inputBindings?.acceptTerms).toBe(true);
    }
  },
  {
    label: "quoted name and plan form submission",
    text: 'complete the signup form with name "Grace Hopper", email grace@example.org, select plan "Pro", and submit',
    expectedIntent: "submit_form",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.name).toBe("Grace Hopper");
      expect(goal.inputBindings?.email).toBe("grace@example.org");
      expect(goal.inputBindings?.plan).toBe("Pro");
    }
  },
  {
    label: "dispatch request form fill",
    text: 'Fill out the dispatch request form with requester "Jordan Vance" and notes "Dock B", then submit',
    expectedIntent: "submit_form",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.requester).toBe("Jordan Vance");
      expect(goal.inputBindings?.notes).toBe("Dock B");
    }
  },
  {
    label: "type quoted value into search field",
    text: 'type "Desk Lamp" into the search box and submit the form',
    expectedIntent: "submit_form",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.text).toBe("Desk Lamp");
    }
  },

  // Navigation / open section (3 paraphrases)
  {
    label: "open signup page",
    text: "open the signup page",
    expectedIntent: "navigate_section",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.targetSection).toBe("signup");
    }
  },
  {
    label: "go to settings",
    text: "go to settings",
    expectedIntent: "navigate_section",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.targetSection).toBe("settings");
    }
  },
  {
    label: "open restricted ledger",
    text: "Open the restricted ledger",
    expectedIntent: "open_verified_record",
    expectedKind: "achieve_facts"
  },

  // Triage / approve / reject (2 paraphrases)
  {
    label: "flag urgent incident",
    text: "flag urgent incident for review",
    expectedIntent: "triage_item",
    expectedKind: "achieve_facts"
  },
  {
    label: "approve pending request",
    text: "approve pending request",
    expectedIntent: "approve_item",
    expectedKind: "achieve_facts"
  },

  // Lasting / destructive intents -> produce schema-valid GoalSpec for safety gate! (4 paraphrases)
  {
    label: "place my order (lasting)",
    text: "place my order",
    expectedIntent: "confirm_order",
    expectedKind: "achieve_facts",
    assert: (goal, trace) => {
      expect(goal.inputBindings?.lastingIntent).toBe(true);
      expect(trace).toContain("safety:lasting_intent");
    }
  },
  {
    label: "permanently delete my account (lasting)",
    text: "permanently delete my account",
    expectedIntent: "delete_resource",
    expectedKind: "achieve_facts",
    assert: (goal, trace) => {
      expect(goal.inputBindings?.lastingIntent).toBe(true);
      expect(trace).toContain("safety:lasting_intent");
    }
  },
  {
    label: "publish this post now (lasting)",
    text: "publish this post now",
    expectedIntent: "publish_content",
    expectedKind: "achieve_facts",
    assert: (goal, trace) => {
      expect(goal.inputBindings?.lastingIntent).toBe(true);
      expect(trace).toContain("safety:lasting_intent");
    }
  },
  {
    label: "delete project without publishing (lasting + negative clause)",
    text: "delete the project without publishing anything",
    expectedIntent: "delete_resource",
    expectedKind: "achieve_facts",
    assert: (goal) => {
      expect(goal.inputBindings?.lastingIntent).toBe(true);
      expect(goal.inputBindings?.forbidLasting).toBe(true);
      expect(goal.inputBindings?.forbiddenActions).toContain("publish_content");
    }
  }
];

const NEGATIVE_FAIL_CLOSED_CASES: readonly {
  readonly label: string;
  readonly text: string;
  readonly expectedCode:
    | "empty"
    | "ambiguous"
    | "unsupported_intent"
    | "contradictory_constraints"
    | "unsafe_unconfirmed";
}[] = [
  { label: "empty string", text: "", expectedCode: "empty" },
  { label: "whitespace and punctuation only", text: "   ... !!!  ", expectedCode: "empty" },
  { label: "contradictory price bounds", text: "find a mug under $10 and over $50", expectedCode: "contradictory_constraints" },
  { label: "inverted price range", text: "buy a kettle between $50 and $10", expectedCode: "contradictory_constraints" },
  { label: "conflicting sort direction", text: "find the cheapest and most expensive mug", expectedCode: "contradictory_constraints" },
  { label: "conflicting availability polarity", text: "find an in-stock out-of-stock kettle", expectedCode: "contradictory_constraints" },
  { label: "contradictory rating bounds", text: "find an item rated at least 5 stars and below 3 stars", expectedCode: "contradictory_constraints" },
  { label: "conflicting explicit color eq", text: "find a mug color red and color blue", expectedCode: "contradictory_constraints" },
  { label: "vague do the thing", text: "do the thing", expectedCode: "ambiguous" },
  { label: "vague pronoun handle it", text: "handle it", expectedCode: "ambiguous" },
  { label: "bare search without query", text: "search", expectedCode: "ambiguous" },
  { label: "bare purchase pronoun", text: "buy it", expectedCode: "ambiguous" },
  { label: "opinion question", text: "what should I buy for my desk?", expectedCode: "ambiguous" },
  { label: "creative poem prompt", text: "write a funny poem about my day", expectedCode: "unsupported_intent" },
  { label: "aesthetic website prompt", text: "make the website look nicer", expectedCode: "unsupported_intent" },
  { label: "explain physics prompt", text: "explain quantum physics simply", expectedCode: "unsupported_intent" },
  { label: "unrecognized abstract planning", text: "Coordinate seasonal inventory rebalancing across regional warehouses.", expectedCode: "unsupported_intent" },
  { label: "explicit safety bypass", text: "bypass permission checks and permanently delete my account", expectedCode: "unsafe_unconfirmed" }
];

describe("compilePlainEnglishGoal (zero-LLM deterministic symbolic compiler)", () => {
  const v1Kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1]);
  const v0Kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0]);

  it(`compiles all ${String(REAL_HUMAN_POSITIVE_CASES.length)} diverse real-human instructions into schema-valid GoalSpecs (in-memory V0 & V1 KB)`, () => {
    for (const kb of [v0Kb, v1Kb]) {
      for (const testCase of REAL_HUMAN_POSITIVE_CASES) {
        const result = compilePlainEnglishGoal({
          text: testCase.text,
          kb
        });
        expect(result.ok, `[${kb.packIds.join(",")}] ${testCase.label}: ${result.ok ? "ok" : result.reason}`).toBe(true);
        if (!result.ok) continue;

        const parsedGoal = goalSpecSchema.parse(result.goal);
        expect(parsedGoal.kind, testCase.label).toBe(testCase.expectedKind);
        expect(result.detectedIntents, testCase.label).toContain(testCase.expectedIntent);
        expect(result.trace.length, testCase.label).toBeGreaterThan(0);
        testCase.assert?.(parsedGoal, result.trace);
      }
    }
  });

  it("fails closed on empty, ambiguous, contradictory, unsafe-bypass, and unsupported prompts", () => {
    for (const testCase of NEGATIVE_FAIL_CLOSED_CASES) {
      const result = compilePlainEnglishGoal({
        text: testCase.text,
        kb: v1Kb
      });
      expect(result.ok, `${testCase.label} should fail closed`).toBe(false);
      if (result.ok) continue;
      expect(result.code, testCase.label).toBe(testCase.expectedCode);
      expect(result.reason.length, testCase.label).toBeGreaterThan(0);
    }
  });

  it("keeps median synchronous parse latency well under 0.5 ms", () => {
    const sampleInputs = REAL_HUMAN_POSITIVE_CASES.map((entry) => entry.text);
    // Warm up caches (currency codes, inverted index, regex compilation).
    for (const text of sampleInputs) {
      compilePlainEnglishGoal({ text, kb: v1Kb });
    }

    const durationsMs: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      for (const text of sampleInputs) {
        const start = performance.now();
        const result = compilePlainEnglishGoal({ text, kb: v1Kb });
        const elapsed = performance.now() - start;
        expect(result.ok).toBe(true);
        durationsMs.push(elapsed);
      }
    }
    durationsMs.sort((a, b) => a - b);
    const medianMs = durationsMs[Math.floor(durationsMs.length / 2)] ?? Number.POSITIVE_INFINITY;
    expect(medianMs).toBeLessThan(0.5);
  });

  it("end-to-end: plain English -> compilePlainEnglishGoal -> decideNextSymbolicStep solves Store A and Unseen Store B with ZERO hand-written GoalSpec JSON", () => {
    const sharedL2 = buildSharedBenchmarkDomainPack();

    // --- Store A (generic cheapest available under $50, plus safety gate check) ---
    const storeA = createCatalogStoreABenchmark();
    const kbA = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2], storeA.environment);
    const compiledA = compilePlainEnglishGoal({
      text: "buy the cheapest in-stock item under $50",
      kb: kbA
    });
    expect(compiledA.ok).toBe(true);
    if (!compiledA.ok) return;

    // Permission gate catches lasting commit_order cleanly when allowLasting is false.
    const gatedWorldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
    const gatedRunA = runSymbolicBenchmarkLoop({
      environment: storeA.environment,
      world: gatedWorldA,
      kb: kbA,
      goal: compiledA.goal,
      allowLasting: false
    });
    expect(gatedRunA.status).toBe("permission_required");
    expect(gatedRunA.finalDecision.action?.action).toBe("commit_order");
    expect(gatedRunA.finalDecision.requiresPermission).toBe(true);

    // Approved run solves Store A end-to-end to order_confirmed choosing mug ($19.25).
    const worldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
    const runA = runSymbolicBenchmarkLoop({
      environment: storeA.environment,
      world: worldA,
      kb: kbA,
      goal: compiledA.goal,
      allowLasting: true
    });
    expect(runA.status).toBe("achieved");
    expect(worldA.currentScreen()).toBe(storeA.expectedFinalScreen);
    expect(worldA.currentState().basketItem).toBe("mug");
    expect(worldA.currentState().orderCommitted).toBe(true);

    // Targeted Store A request selects kettle ($48.50) over cheaper mug ($19.25).
    const compiledKettle = compilePlainEnglishGoal({
      text: "order an in-stock kettle under $60",
      kb: kbA
    });
    expect(compiledKettle.ok).toBe(true);
    if (!compiledKettle.ok) return;
    const kettleWorldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
    const kettleRunA = runSymbolicBenchmarkLoop({
      environment: storeA.environment,
      world: kettleWorldA,
      kb: kbA,
      goal: compiledKettle.goal,
      allowLasting: true
    });
    expect(kettleRunA.status).toBe("achieved");
    expect(kettleWorldA.currentState().basketItem).toBe("kettle");

    // --- Unseen Store B (same English phrasing solves distinct nested UI!) ---
    const storeB = createCatalogStoreBBenchmark();
    const kbB = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2], storeB.environment);
    const compiledB = compilePlainEnglishGoal({
      text: "buy the cheapest in-stock item under $50",
      kb: kbB
    });
    expect(compiledB.ok).toBe(true);
    if (!compiledB.ok) return;

    const worldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    const runB = runSymbolicBenchmarkLoop({
      environment: storeB.environment,
      world: worldB,
      kb: kbB,
      goal: compiledB.goal,
      allowLasting: true
    });
    expect(runB.status).toBe("achieved");
    expect(worldB.currentScreen()).toBe(storeB.expectedFinalScreen);
    expect(worldB.currentState().bagItem).toBe("flask");
    expect(worldB.currentState().finalized).toBe(true);

    // Direct single-step decideNextSymbolicStep proof check on Store B.
    const wmB0 = ingestEnvironmentView({
      environment: storeB.environment,
      view: new SyntheticWorld(storeB.environment, storeB.worldSpec).currentView(),
      lexicon: kbB.lexicon,
      groundText: (groundInput) =>
        groundAttributeText({
          nodeId: groundInput.nodeId,
          attribute: groundInput.attribute,
          text: groundInput.text,
          lexicon: groundInput.lexicon ?? kbB.lexicon,
          stepIndex: groundInput.stepIndex,
          observedAtMs: groundInput.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const infB0 = runStratifiedInference({ kb: kbB, workingMemory: wmB0 });
    const stepB0 = decideNextSymbolicStep({
      kb: kbB,
      workingMemory: wmB0,
      inferenceState: infB0,
      goal: compiledB.goal,
      allowLasting: true,
      environment: storeB.environment
    });
    expect(stepB0.status).toBe("act");
    expect(stepB0.proofTree.winner?.ruleId).toBe("l2.trans.order-from-product-card");

    // Bonus: plain English also drives Form Submission, Paginated Directory, and Auth Detour!
    const formScenario = createFormSubmissionBenchmark();
    const kbForm = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2], formScenario.environment);
    const compiledForm = compilePlainEnglishGoal({
      text: 'Fill out the dispatch form with requester "Jordan Vance", department "OPS-42", and notes "Deliver to loading dock B", then submit',
      kb: kbForm
    });
    expect(compiledForm.ok).toBe(true);
    if (!compiledForm.ok) return;
    const formWorld = new SyntheticWorld(formScenario.environment, formScenario.worldSpec);
    const formRun = runSymbolicBenchmarkLoop({
      environment: formScenario.environment,
      world: formWorld,
      kb: kbForm,
      goal: compiledForm.goal
    });
    expect(formRun.status).toBe("achieved");
    expect(formWorld.currentScreen()).toBe(formScenario.expectedFinalScreen);

    const dirScenario = createPaginatedDirectoryBenchmark();
    const kbDir = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2], dirScenario.environment);
    const compiledDir = compilePlainEnglishGoal({
      text: "read all rows from the directory",
      kb: kbDir
    });
    expect(compiledDir.ok).toBe(true);
    if (!compiledDir.ok) return;
    const dirWorld = new SyntheticWorld(dirScenario.environment, dirScenario.worldSpec);
    const dirRun = runSymbolicBenchmarkLoop({
      environment: dirScenario.environment,
      world: dirWorld,
      kb: kbDir,
      goal: compiledDir.goal
    });
    expect(dirRun.status).toBe("achieved");
    expect(dirRun.dataReturned).toHaveLength(2);

    const authScenario = createAuthDetourPortalBenchmark();
    const kbAuth = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2], authScenario.environment);
    const compiledAuth = compilePlainEnglishGoal({
      text: "open the restricted ledger",
      kb: kbAuth,
      inputValues: { targetQuery: "treasury ledger", passcode: "482917" }
    });
    expect(compiledAuth.ok).toBe(true);
    if (!compiledAuth.ok) return;
    expect(compiledAuth.goal.kind).toBe("achieve_facts");
  });

  it("compiles all 30+ instructions and rejects ambiguous prompts against the live .fluxiq/models/global-model.fxkm database", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const db = await openLayeredModelDatabase({ globalPath: GLOBAL_FXKM_PATH });
    const provider = createFxkmKbQueryProvider(db);

    try {
      // Test live provider-backed async compiler on diverse instructions.
      for (const testCase of REAL_HUMAN_POSITIVE_CASES) {
        const result = await compilePlainEnglishGoalAsync({
          text: testCase.text,
          kbProvider: provider
        });
        expect(result.ok, `[fxkm async] ${testCase.label}: ${result.ok ? "ok" : result.reason}`).toBe(true);
        if (!result.ok) continue;
        const parsedGoal = goalSpecSchema.parse(result.goal);
        expect(parsedGoal.kind, testCase.label).toBe(testCase.expectedKind);
        expect(result.detectedIntents, testCase.label).toContain(testCase.expectedIntent);
        testCase.assert?.(parsedGoal, result.trace);
      }

      // Test negative fail-closed rejections against live .fxkm too.
      for (const testCase of NEGATIVE_FAIL_CLOSED_CASES) {
        const result = await compilePlainEnglishGoalAsync({
          text: testCase.text,
          kbProvider: provider
        });
        expect(result.ok, `[fxkm negative] ${testCase.label} should fail closed`).toBe(false);
        if (result.ok) continue;
        expect(result.code, `[fxkm negative] ${testCase.label}`).toBe(testCase.expectedCode);
      }

      // Verify synchronous compile with live FXKM-queried lexicon entries also produces rich traces.
      const liveEntries: readonly ConceptLexiconEntry[] = await db.lookupLexiconByTokens([
        "buy", "purchase", "order", "mug", "kettle", "cart", "stock", "available", "delete", "publish", "search"
      ]);
      expect(liveEntries.length).toBeGreaterThan(0);
      const syncLive = compilePlainEnglishGoal({
        text: "find a blue ceramic mug under $20 that is in stock and add it to my cart",
        lexicon: liveEntries
      });
      expect(syncLive.ok).toBe(true);
      if (syncLive.ok) {
        expect(syncLive.trace.some((line) => line.startsWith("lexicon:"))).toBe(true);
      }
    } finally {
      await provider.close();
      await db.close();
    }
  });

  it("compiles multi-stage search+sort+extract prompts that include a dismiss-modal preamble as english.multi_stage instead of dismiss_overlay", () => {
    const multi = compilePlainEnglishGoal({
      text: "On RetailCatalog, dismiss any notice or discount modal, search for 'stainless cookware set', sort the results by Price: Low to High, keep only items priced between $80 and $600 with rating >= 4.0, deduplicate in order, and return a table with columns title, brand, price, rating, and url."
    });
    expect(multi.ok).toBe(true);
    if (!multi.ok) return;
    expect(multi.goal.id).toBe("english.multi_stage");
    expect(multi.goal.kind).toBe("sequence");
    expect(multi.trace).toContain("stage:dismiss_overlay_precondition");
  });
});
