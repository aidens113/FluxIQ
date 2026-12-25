import { describe, expect, it } from "vitest";
import { contrastiveProofTreeSchema, scoreBreakdownSchema } from "@fluxiq/contracts/connections";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { decideNextSymbolicStep, extractForEachSourceItems } from "../index.ts";
import { atom, clause, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

function createTestEnv(): Environment {
  return defineEnvironment({
    id: "source-hint-test-env",
    title: "Source Hint Ranking Neutral Test Environment",
    runtime: "source-hint-test",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      heading: { weight: 3, compare: "text" },
      title: { weight: 3, compare: "text" },
      name: { weight: 3, compare: "text" },
      description: { weight: 2, compare: "text" },
      caption: { weight: 3, compare: "text" },
      summary: { weight: 2, compare: "text" },
      href: { weight: 2, compare: "exact" },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label", "caption", "heading"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      read_list: {
        description: "Read structured records from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "text", "caption", "summary"],
        explorable: true,
        repeatable: true
      }
    },
    guidance: { instructions: "Operate controls and extract structured records." },
    words: { view: "screen", node: "item" }
  });
}

function buildPlannerFixture() {
  const environment = createTestEnv();
  const kb = compileKnowledgeBase(
    [
      FLUXIQ_GLOBAL_MODEL_V0,
      makePack([
        makeTrans(
          "l2.read-list",
          [
            clause(atom("active_goal_kind", lit("extract_data"))),
            clause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
          ],
          "read_list",
          v("list", "nodeId"),
          "read_only"
        ),
        makeTrans(
          "l2.open-item",
          [
            clause(atom("active_goal_kind", lit("for_each"))),
            clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
          ],
          "activate",
          v("ctrl", "nodeId"),
          "read_only"
        )
      ])
    ],
    environment
  );
  return { environment, kb };
}

function ingest(
  environment: Environment,
  kb: ReturnType<typeof compileKnowledgeBase>,
  view: EnvironmentView
) {
  const workingMemory = ingestEnvironmentView({
    environment,
    view,
    lexicon: kb.lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 5_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { workingMemory, inferenceState };
}

describe("sourceHint candidate ranking for data-returning actions", () => {
  it("selects Mission summary over Overview and Specifications for sourceHint 'crewed Apollo missions'", () => {
    const { environment, kb } = buildPlannerFixture();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "encyclopedia_article" },
      nodes: [
        { ref: "a-overview", attributes: { role: "table", label: "Overview", rowCount: 40 }, actions: ["read_list"] },
        { ref: "b-specs", attributes: { role: "table", label: "Specifications", rowCount: 25 }, actions: ["read_list"] },
        { ref: "z-missions", attributes: { role: "table", label: "Mission summary", rowCount: 11 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(environment, kb, view);

    const goal: GoalSpec = {
      id: "extract-apollo-missions",
      kind: "extract_data",
      fields: ["mission", "launch_date"],
      extraction: {
        sourceHint: "crewed Apollo missions"
      }
    };

    const decision = decideNextSymbolicStep({
      kb,
      environment,
      workingMemory,
      inferenceState,
      goal,
      nowMs: 5_000
    });

    expect(decision.status).toBe("act");
    expect(decision.action?.action).toBe("read_list");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("z-missions");
    expect(() => contrastiveProofTreeSchema.parse(decision.proofTree)).not.toThrow();
    expect(() => scoreBreakdownSchema.parse(decision.proofTree.scoreBreakdown)).not.toThrow();

    const hintContrib = decision.proofTree.scoreBreakdown?.contributions.find(
      (item) => item.dimension === "sourceHintMatch"
    );
    expect(hintContrib).toBeDefined();
    expect(hintContrib?.weight).toBe(40);
    expect(hintContrib?.contribution).toBeGreaterThan(0);
    expect(hintContrib?.note).toBe("matched=1/3");

    const runnerUpScores = decision.proofTree.runnerUps
      .filter((r) => r.reason === "outranked")
      .map((r) => r.scoreBreakdown?.totalScore ?? 0);
    expect(runnerUpScores).toHaveLength(2);
    for (const score of runnerUpScores) {
      expect(decision.proofTree.scoreBreakdown!.totalScore).toBeGreaterThan(score);
    }
  });

  it("selects Instance methods over Array for sourceHint 'array instance methods'", () => {
    const { environment, kb } = buildPlannerFixture();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "reference_doc" },
      nodes: [
        { ref: "a-array", attributes: { role: "list", label: "Array", rowCount: 30 }, actions: ["read_list"] },
        { ref: "z-methods", attributes: { role: "list", label: "Instance methods", rowCount: 6 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(environment, kb, view);

    const goal: GoalSpec = {
      id: "extract-array-methods",
      kind: "extract_data",
      fields: ["term", "description"],
      extraction: {
        sourceHint: "array instance methods"
      }
    };

    const decision = decideNextSymbolicStep({
      kb,
      environment,
      workingMemory,
      inferenceState,
      goal,
      nowMs: 5_000
    });

    expect(decision.status).toBe("act");
    expect(decision.action?.action).toBe("read_list");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("z-methods");

    const winnerHint = decision.proofTree.scoreBreakdown?.contributions.find(
      (item) => item.dimension === "sourceHintMatch"
    );
    const outrankedRunner = decision.proofTree.runnerUps.find((r) => r.reason === "outranked");
    const runnerHint = outrankedRunner?.scoreBreakdown?.contributions.find(
      (item) => item.dimension === "sourceHintMatch"
    );
    expect(winnerHint?.note).toBe("matched=2/3");
    expect(runnerHint?.note).toBe("matched=1/3");
    expect(winnerHint!.contribution).toBeGreaterThan(runnerHint!.contribution);
  });

  it("drops generic container stop-words from sourceHint and inspects caption/heading/summary attributes", () => {
    const { environment, kb } = buildPlannerFixture();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "wiki_page" },
      nodes: [
        { ref: "a-equip", attributes: { role: "table", label: "Equipment table", rowCount: 20 }, actions: ["read_list"] },
        { ref: "z-quests", attributes: { role: "table", caption: "Quests", summary: "All story quests", rowCount: 10 }, actions: ["read_list"] }
      ]
    };
    const { workingMemory, inferenceState } = ingest(environment, kb, view);

    const goal: GoalSpec = {
      id: "extract-quests",
      kind: "extract_data",
      fields: ["quest", "reward"],
      extraction: {
        sourceHint: "the main quest table"
      }
    };

    const decision = decideNextSymbolicStep({
      kb,
      environment,
      workingMemory,
      inferenceState,
      goal,
      nowMs: 5_000
    });

    expect(decision.status).toBe("act");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("z-quests");

    const winnerHint = decision.proofTree.scoreBreakdown?.contributions.find(
      (item) => item.dimension === "sourceHintMatch"
    );
    const outrankedRunner = decision.proofTree.runnerUps.find((r) => r.reason === "outranked");
    const runnerHint = outrankedRunner?.scoreBreakdown?.contributions.find(
      (item) => item.dimension === "sourceHintMatch"
    );
    expect(winnerHint?.rawValue).toBe(1);
    expect(winnerHint?.contribution).toBe(40);
    expect(runnerHint?.contribution).toBe(0);
  });
});

describe("extractForEachSourceItems and for_each drill-down on definition-list and heading records", () => {
  it("extracts clean itemId, label, address, and ref from term / term_url definition-list records", () => {
    const items = extractForEachSourceItems([
      {
        rows: [
          {
            term: "Array.prototype.at()",
            term_url: "/docs/Array/at",
            definition: "Returns the item at the given integer index."
          },
          {
            term: "Array.prototype.concat()",
            term_url: "/docs/Array/concat",
            term_ref: "link-concat",
            definition: "Merges two or more arrays."
          }
        ]
      }
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      itemId: "Array.prototype.at()",
      label: "Array.prototype.at()",
      address: "/docs/Array/at"
    });
    expect(items[0]?.tokens.has("array")).toBe(true);
    expect(items[0]?.tokens.has("at")).toBe(true);

    expect(items[1]).toMatchObject({
      itemId: "link-concat",
      label: "Array.prototype.concat()",
      ref: "link-concat",
      address: "/docs/Array/concat"
    });
  });

  it("extracts clean itemId, label, and address from heading-keyed records (h2_*, h3_*)", () => {
    const items = extractForEachSourceItems([
      {
        rows: [
          {
            h2_mission: "Apollo 11",
            h2_mission_url: "/wiki/Apollo_11",
            crew: "3"
          },
          {
            h2_section: "Instance methods",
            h3_method: "Array.prototype.map()",
            h3_method_url: "/docs/Array/map"
          }
        ]
      }
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      itemId: "Apollo 11",
      label: "Apollo 11",
      address: "/wiki/Apollo_11"
    });
    expect(items[1]).toMatchObject({
      itemId: "Array.prototype.map()",
      label: "Array.prototype.map()",
      address: "/docs/Array/map"
    });
  });

  it("immediately opens the first definition-list item link during for_each drill-down", () => {
    const { environment, kb } = buildPlannerFixture();
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "array_docs" },
      nodes: [
        {
          ref: "nav-home",
          attributes: { role: "link", label: "Home", href: "/" },
          actions: ["activate"]
        },
        {
          ref: "link-at",
          attributes: { role: "link", label: "Array.prototype.at()", href: "/docs/Array/at" },
          actions: ["activate"]
        },
        {
          ref: "link-concat",
          attributes: { role: "link", label: "Array.prototype.concat()", href: "/docs/Array/concat" },
          actions: ["activate"]
        }
      ]
    };
    const { workingMemory, inferenceState } = ingest(environment, kb, view);

    const goal: GoalSpec = {
      id: "drill-array-methods",
      kind: "for_each",
      limit: 2,
      source: {
        id: "src-methods",
        kind: "extract_data",
        fields: ["term", "term_url"],
        extraction: {
          sourceHint: "array instance methods",
          rowLimit: 2
        }
      },
      itemGoal: {
        id: "item-syntax",
        kind: "extract_data",
        fields: ["syntax", "return_value"]
      }
    };

    const decision = decideNextSymbolicStep({
      kb,
      environment,
      workingMemory,
      inferenceState,
      goal,
      dataReturned: [
        {
          rows: [
            { term: "Array.prototype.at()", term_url: "/docs/Array/at" },
            { term: "Array.prototype.concat()", term_url: "/docs/Array/concat" }
          ]
        }
      ],
      nowMs: 5_000
    });

    expect(decision.status).toBe("act");
    expect(decision.forEachAction).toBe("open_next_item");
    expect(decision.action?.action).toBe("activate");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("link-at");
    expect(decision.forEachUpdate?.activeItemId).toBe("Array.prototype.at()");
  });
});
