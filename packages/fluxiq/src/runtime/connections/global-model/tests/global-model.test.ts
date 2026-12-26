import {
  computeKnowledgePackDigest,
  knowledgePackSchema,
  type FactRule,
  type FactTerm,
  type KnowledgePack,
  type KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { groundAttributeText, matchLexicon } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  CORE_LEXICON_ENTRIES,
  FLUXIQ_GLOBAL_MODEL_V0,
  GLOBAL_FIELD_ALIAS_FACTS,
  GLOBAL_FIELD_PROJECTION_FACTS,
  GLOBAL_L1_RULES,
  GLOBAL_TAXONOMY_FACTS
} from "../index.ts";

function buildNeutralTestEnvironment(): Environment {
  return defineEnvironment({
    id: "test-neutral-records",
    title: "Neutral Records Environment",
    runtime: "neutral-records",
    attributes: {
      role: { weight: 1, showToModel: false },
      label: { weight: 1, showToModel: true },
      text: { weight: 1, showToModel: true },
      disabled: { weight: 0.5, showToModel: true }
    },
    identity: {
      idFrom: ["role", "label", "text"]
    },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() })
      }
    },
    guidance: {
      instructions: "Operate controls and inspect structured records."
    }
  });
}

function ingestAndGroundView(view: EnvironmentView, environment: Environment) {
  return ingestEnvironmentView({
    environment,
    view,
    lexicon: CORE_LEXICON_ENTRIES,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? CORE_LEXICON_ENTRIES,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 0
  });
}

function hasDerived(
  facts: readonly { readonly predicate: string; readonly args: readonly FactTerm[]; readonly truth: string }[],
  predicate: string,
  expectedArgs: readonly FactTerm[],
  expectedTruth = "true"
): boolean {
  return facts.some(
    (fact) =>
      fact.predicate === predicate &&
      fact.truth === expectedTruth &&
      fact.args.length === expectedArgs.length &&
      fact.args.every((arg, index) => {
        const expected = expectedArgs[index]!;
        if (arg.kind !== expected.kind) return false;
        if (arg.kind === "nodeId" && expected.kind === "nodeId") return arg.nodeId === expected.nodeId;
        if (arg.kind === "literal" && expected.kind === "literal") return arg.value === expected.value;
        return false;
      })
  );
}

describe("global-model", () => {
  it("validates FLUXIQ_GLOBAL_MODEL_V0 against knowledgePackSchema with matching SHA-256 digest", () => {
    const parsed = knowledgePackSchema.parse(FLUXIQ_GLOBAL_MODEL_V0);
    expect(parsed.layer).toBe("l1_global");
    expect(parsed.license).toBe("Apache-2.0 / CC-BY-4.0 curated");
    expect(parsed.digest).toBe(computeKnowledgePackDigest(FLUXIQ_GLOBAL_MODEL_V0));
  });

  it("has unique IDs across all facts, lexicon entries, and L1 rules", () => {
    const factIds = new Set(GLOBAL_TAXONOMY_FACTS.map((fact) => fact.id));
    expect(factIds.size).toBe(GLOBAL_TAXONOMY_FACTS.length);

    const lexIds = new Set(CORE_LEXICON_ENTRIES.map((entry) => entry.id));
    expect(lexIds.size).toBe(CORE_LEXICON_ENTRIES.length);

    const ruleIds = new Set(GLOBAL_L1_RULES.map((rule) => rule.id));
    expect(ruleIds.size).toBe(GLOBAL_L1_RULES.length);
  });

  it("contains required domain-neutral taxonomy facts and core lexicon concepts", () => {
    const hasFact = (predicate: string, subject: string, object: string): boolean =>
      GLOBAL_TAXONOMY_FACTS.some(
        (fact) =>
          fact.predicate === predicate &&
          fact.args[0]?.kind === "literal" &&
          fact.args[0].value === subject &&
          fact.args[1]?.kind === "literal" &&
          fact.args[1].value === object
      );

    expect(hasFact("is_a", "mug", "drinkware")).toBe(true);
    expect(hasFact("is_a", "drinkware", "product")).toBe(true);
    expect(hasFact("is_a", "beverage_ware", "product")).toBe(true);
    expect(hasFact("negates", "out_of_stock", "available")).toBe(true);
    expect(hasFact("associated_with", "basket", "cart")).toBe(true);
    expect(hasFact("associated_with", "bag", "cart")).toBe(true);
    expect(hasFact("is_a", "sort_control", "control")).toBe(true);
    expect(hasFact("is_a", "search_input", "input_control")).toBe(true);
    expect(hasFact("is_a", "nav_section", "control")).toBe(true);
    expect(hasFact("is_a", "detail_target", "navigation_target")).toBe(true);
    expect(hasFact("is_a", "grid_container", "container")).toBe(true);
    expect(hasFact("is_a", "record_row", "container")).toBe(true);

    const concepts = new Set(CORE_LEXICON_ENTRIES.map((entry) => entry.concept));
    const requiredConcepts = [
      "add_to_cart",
      "open_item",
      "submit_form",
      "confirm_order",
      "available",
      "unavailable",
      "auth_gate",
      "next_batch",
      "previous_batch",
      "search",
      "remove_item",
      "validation_error",
      "order_confirmed",
      "triage_flag",
      "sort_control",
      "search_input",
      "nav_section",
      "detail_target",
      "grid_container",
      "record_row"
    ];
    for (const concept of requiredConcepts) {
      expect(concepts.has(concept)).toBe(true);
    }
  });

  it("keeps L1 FactRules strictly stratified across strata 0-5 with S0-S3 view_state headroom and no cycles", () => {
    const predicateStratum = new Map<string, number>();

    for (const rule of GLOBAL_L1_RULES) {
      expect(rule.kind).toBe("fact");
      expect(rule.layer).toBe("l1_global");
      expect(rule.stratum).toBeGreaterThanOrEqual(0);
      expect(rule.stratum).toBeLessThanOrEqual(5);

      const headPredicate = rule.assert.predicate;
      const existing = predicateStratum.get(headPredicate);
      if (existing !== undefined) {
        expect(existing).toBe(rule.stratum);
      } else {
        predicateStratum.set(headPredicate, rule.stratum);
      }
    }

    for (const rule of GLOBAL_L1_RULES) {
      for (const clause of rule.when) {
        const bodyStratum = predicateStratum.get(clause.atom.predicate);
        if (bodyStratum !== undefined) {
          expect(bodyStratum).toBeLessThan(rule.stratum);
        }
      }
    }

    const stratumOf = (id: string): number | undefined =>
      GLOBAL_L1_RULES.find((rule) => rule.id === id)?.stratum;
    expect(stratumOf("l1.rule.view-blocked-auth-gate")).toBe(4);
    expect(stratumOf("l1.rule.view-blocked-validation-error")).toBe(4);
    expect(stratumOf("l1.rule.workflow-status-completed")).toBe(5);
    expect(stratumOf("l1.rule.workflow-status-blocked")).toBe(5);
  });

  it("allows an L2 view_state rule at stratum 3 (negating a stratum-2 predicate) to verify and drive L1 consumers", () => {
    const makeL2Rule = (
      id: string,
      stratum: number,
      when: FactRule["when"],
      assert: FactRule["assert"]
    ): FactRule => ({
      kind: "fact",
      id,
      name: id,
      description: id,
      stratum,
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 2,
        distinctContextCount: 1,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: when.length,
        recencyMs: 0,
        linguisticMatchStrength: 1,
        supportIds: ["test-l2-strata"],
        logicalCounterexampleIds: [],
        source: "test-l2-strata"
      },
      when,
      assert,
      assertTruth: "true",
      enabled: true
    });

    const buildPack = (id: string, rules: readonly FactRule[]): KnowledgePack => {
      const payload: KnowledgePackDigestInput = {
        schemaVersion: "1.0.0",
        id,
        version: "0.1.0",
        name: id,
        layer: "l2_environment",
        dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
        facts: [],
        lexicon: [],
        rules: [...rules]
      };
      return { ...payload, digest: computeKnowledgePackDigest(payload) };
    };

    const env = buildNeutralTestEnvironment();
    const l2Rules: readonly FactRule[] = [
      makeL2Rule(
        "l2.test.overlay-active",
        1,
        [{ atom: { predicate: "node_attr", args: [{ kind: "variable", name: "o", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "overlay" }] }, expectedTruth: "true" }],
        { predicate: "pending_overlay_container", args: [{ kind: "variable", name: "o", valueType: "nodeId" }] }
      ),
      makeL2Rule(
        "l2.test.overlay-apply-control",
        1,
        [
          { atom: { predicate: "child_of", args: [{ kind: "variable", name: "c", valueType: "nodeId" }, { kind: "variable", name: "o", valueType: "nodeId" }] }, expectedTruth: "true" },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "c", valueType: "nodeId" }, { kind: "literal", value: "label" }, { kind: "literal", value: "Apply" }] }, expectedTruth: "true" }
        ],
        { predicate: "overlay_has_apply", args: [{ kind: "variable", name: "o", valueType: "nodeId" }] }
      ),
      makeL2Rule(
        "l2.test.in-pending-apply-overlay",
        2,
        [
          { atom: { predicate: "pending_overlay_container", args: [{ kind: "variable", name: "o", valueType: "nodeId" }] }, expectedTruth: "true" },
          { atom: { predicate: "overlay_has_apply", args: [{ kind: "variable", name: "o", valueType: "nodeId" }] }, expectedTruth: "true" }
        ],
        { predicate: "in_pending_apply_overlay", args: [] }
      ),
      makeL2Rule(
        "l2.test.view-state-confirmed-outside-overlay",
        3,
        [
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "s", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "status" }] }, expectedTruth: "true" },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "s", valueType: "nodeId" }, { kind: "literal", value: "label" }, { kind: "literal", value: "ready" }] }, expectedTruth: "true" },
          { atom: { predicate: "in_pending_apply_overlay", args: [] }, expectedTruth: "unknown" }
        ],
        { predicate: "view_state", args: [{ kind: "literal", value: "order_confirmed" }] }
      ),
      makeL2Rule(
        "l2.test.view-state-auth-outside-overlay",
        3,
        [
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "s", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "status" }] }, expectedTruth: "true" },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "s", valueType: "nodeId" }, { kind: "literal", value: "label" }, { kind: "literal", value: "challenge" }] }, expectedTruth: "true" },
          { atom: { predicate: "in_pending_apply_overlay", args: [] }, expectedTruth: "unknown" }
        ],
        { predicate: "view_state", args: [{ kind: "literal", value: "auth_gate" }] }
      )
    ];

    const l2Pack = buildPack("test.l2.view-state-stratum3", l2Rules);
    const verification = verifyKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], env, { rejectShadowedRules: true });
    expect(verification.ok).toBe(true);
    expect(verification.issues).toEqual([]);

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], env);

    // Case A: Pending-apply overlay suppresses S3 view_state(order_confirmed) and S5 workflow_status(completed).
    const suppressedView: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "s1", attributes: { role: "status", label: "ready" } },
        {
          ref: "ov1",
          attributes: { role: "overlay", label: "Options" },
          children: [{ ref: "btn1", attributes: { role: "control", label: "Apply" }, actions: ["activate"] }]
        }
      ]
    };
    const suppressedResult = runStratifiedInference({ kb, workingMemory: ingestAndGroundView(suppressedView, env) });
    expect(hasDerived(suppressedResult.derivedFacts, "in_pending_apply_overlay", [])).toBe(true);
    expect(hasDerived(suppressedResult.derivedFacts, "view_state", [{ kind: "literal", value: "order_confirmed" }])).toBe(false);
    expect(hasDerived(suppressedResult.derivedFacts, "workflow_status", [{ kind: "literal", value: "completed" }])).toBe(false);

    // Case B: Without overlay, S3 view_state(order_confirmed) feeds S5 workflow_status(completed).
    const completedView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "s1", attributes: { role: "status", label: "ready" } }]
    };
    const completedResult = runStratifiedInference({ kb, workingMemory: ingestAndGroundView(completedView, env) });
    expect(hasDerived(completedResult.derivedFacts, "view_state", [{ kind: "literal", value: "order_confirmed" }])).toBe(true);
    expect(hasDerived(completedResult.derivedFacts, "workflow_status", [{ kind: "literal", value: "completed" }])).toBe(true);

    // Case C: Without overlay, S3 view_state(auth_gate) feeds S4 view_blocked and S5 workflow_status(blocked).
    const authView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "s1", attributes: { role: "status", label: "challenge" } }]
    };
    const authResult = runStratifiedInference({ kb, workingMemory: ingestAndGroundView(authView, env) });
    expect(hasDerived(authResult.derivedFacts, "view_state", [{ kind: "literal", value: "auth_gate" }])).toBe(true);
    expect(hasDerived(authResult.derivedFacts, "view_blocked", [{ kind: "literal", value: "auth_gate" }])).toBe(true);
    expect(hasDerived(authResult.derivedFacts, "workflow_status", [{ kind: "literal", value: "blocked" }])).toBe(true);

    // Boundary check: an L2 view_state producer at stratum 4 is still rejected as invalid_stratum.
    const tooHighPack = buildPack("test.l2.view-state-stratum4", [
      makeL2Rule(
        "l2.test.view-state-s4-collision",
        4,
        [{ atom: { predicate: "node_attr", args: [{ kind: "variable", name: "s", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "status" }] }, expectedTruth: "true" }],
        { predicate: "view_state", args: [{ kind: "literal", value: "auth_gate" }] }
      )
    ]);
    const boundaryResult = verifyKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, tooHighPack], env, { rejectShadowedRules: true });
    expect(boundaryResult.ok).toBe(false);
    expect(
      boundaryResult.issues.some(
        (issue) => issue.code === "invalid_stratum" && issue.relatedRuleId === "l2.test.view-state-s4-collision"
      )
    ).toBe(true);
  });

  it("eliminates open/return false triggers, matches pagination cues, and gates submit_form via actionability", () => {
    const probe = "open 'show' section, return every post with submittedDate";
    const matches = matchLexicon(probe, CORE_LEXICON_ENTRIES);
    const concepts = new Set(matches.map((match) => match.concept));

    expect(concepts.has("available")).toBe(false);
    expect(concepts.has("previous_batch")).toBe(false);
    expect(concepts.has("open_item")).toBe(true);
    expect(concepts.has("nav_section")).toBe(true);

    // Explicit availability and back-navigation phrases still match.
    expect(matchLexicon("in stock", CORE_LEXICON_ENTRIES).some((m) => m.concept === "available")).toBe(true);
    expect(matchLexicon("available now", CORE_LEXICON_ENTRIES).some((m) => m.concept === "available")).toBe(true);
    expect(matchLexicon("previous", CORE_LEXICON_ENTRIES).some((m) => m.concept === "previous_batch")).toBe(true);
    expect(matchLexicon("back", CORE_LEXICON_ENTRIES).some((m) => m.concept === "previous_batch")).toBe(true);
    expect(matchLexicon("prev", CORE_LEXICON_ENTRIES).some((m) => m.concept === "previous_batch")).toBe(true);

    // Bare "return" does not trigger previous_batch.
    expect(matchLexicon("return", CORE_LEXICON_ENTRIES).some((m) => m.concept === "previous_batch")).toBe(false);

    // Timestamp attribute identifiers do not trigger submit_form via removed create/update synonyms.
    expect(matchLexicon("createdAt", CORE_LEXICON_ENTRIES).some((m) => m.concept === "submit_form")).toBe(false);
    expect(matchLexicon("updatedAt", CORE_LEXICON_ENTRIES).some((m) => m.concept === "submit_form")).toBe(false);

    // Pagination cues match next_batch.
    for (const phrase of ["More", "older", "show more", "load more", "next batch"]) {
      expect(
        matchLexicon(phrase, CORE_LEXICON_ENTRIES).some((m) => m.concept === "next_batch"),
        `Expected "${phrase}" to match next_batch`
      ).toBe(true);
    }

    // New neutral structural/navigation concepts match cleanly.
    expect(matchLexicon("sort by", CORE_LEXICON_ENTRIES).some((m) => m.concept === "sort_control")).toBe(true);
    expect(matchLexicon("search field", CORE_LEXICON_ENTRIES).some((m) => m.concept === "search_input")).toBe(true);
    expect(matchLexicon("data grid", CORE_LEXICON_ENTRIES).some((m) => m.concept === "grid_container")).toBe(true);
    expect(matchLexicon("record row", CORE_LEXICON_ENTRIES).some((m) => m.concept === "record_row")).toBe(true);
    expect(matchLexicon("item details", CORE_LEXICON_ENTRIES).some((m) => m.concept === "detail_target")).toBe(true);

    // L1 actionable_submit_control gates submit_form strictly to actionable non-disabled nodes.
    const env = buildNeutralTestEnvironment();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "label-node", attributes: { role: "label", label: "submittedDate" } },
        { ref: "btn-node", attributes: { role: "control", label: "Submit" }, actions: ["activate"] },
        { ref: "disabled-btn", attributes: { role: "control", label: "Submit", disabled: true }, actions: ["activate"] }
      ]
    };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const wm = ingestAndGroundView(view, env);
    const labelNodeId = [...wm.nodes.values()].find((n) => n.attributes.label === "submittedDate")!.nodeId;
    const enabledBtnId = [...wm.nodes.values()].find((n) => n.attributes.label === "Submit" && n.attributes.disabled !== true)!.nodeId;
    const disabledBtnId = [...wm.nodes.values()].find((n) => n.attributes.disabled === true)!.nodeId;
    const inferred = runStratifiedInference({ kb, workingMemory: wm });

    expect(hasDerived(inferred.derivedFacts, "actionable_submit_control", [{ kind: "nodeId", nodeId: labelNodeId }])).toBe(false);
    expect(hasDerived(inferred.derivedFacts, "actionable_submit_control", [{ kind: "nodeId", nodeId: disabledBtnId }])).toBe(false);
    expect(hasDerived(inferred.derivedFacts, "actionable_submit_control", [{ kind: "nodeId", nodeId: enabledBtnId }])).toBe(true);
  });

  it("declares complete domain-neutral field_alias and field_projection facts with zero web vocabulary", () => {
    const expectedAliases: Readonly<Record<string, readonly string[]>> = {
      score: ["points", "votes", "upvotes", "karma", "upvoter", "voter", "voters"],
      author: ["owner", "creator", "by", "maintainer"],
      comments: ["replies", "responses", "discussions"],
      title: ["name", "label", "heading", "subject", "repo", "repository", "package", "project", "crate", "mission", "method"],
      identifier: ["id", "code", "key"],
      published_at: ["submitted_date", "release_date", "launch_date", "first_published", "created_at", "date", "updated_at"],
      stars: ["stargazers", "favorites"],
      downloads: ["installs"],
      duration: ["length", "runtime", "elapsed"],
      summary: ["description", "abstract", "excerpt", "overview"],
      tags: ["labels", "topics", "categories", "keywords"],
      level: ["lvl", "tier", "rank"],
      resource_ref: ["reference", "target_ref"]
    };

    const aliasPairs = new Set(
      GLOBAL_FIELD_ALIAS_FACTS.map((fact) => {
        expect(fact.predicate).toBe("field_alias");
        const canonical = fact.args[0]?.kind === "literal" ? String(fact.args[0].value) : "";
        const alias = fact.args[1]?.kind === "literal" ? String(fact.args[1].value) : "";
        return `${canonical}:${alias}`;
      })
    );

    const bannedWebAliases = new Set(["url", "href", "link", "html", "dom", "table", "page", "click", "scroll"]);
    let expectedCount = 0;
    for (const [canonical, aliases] of Object.entries(expectedAliases)) {
      for (const alias of aliases) {
        expectedCount += 1;
        expect(bannedWebAliases.has(alias)).toBe(false);
        expect(aliasPairs.has(`${canonical}:${alias}`), `Missing field_alias(${canonical}, ${alias})`).toBe(true);
      }
    }
    expect(GLOBAL_FIELD_ALIAS_FACTS).toHaveLength(expectedCount);

    const projectionKeys = new Set(
      GLOBAL_FIELD_PROJECTION_FACTS.map((fact) => {
        expect(fact.predicate).toBe("field_projection");
        expect(fact.args[0]?.kind).toBe("literal");
        expect(fact.args[1]?.kind).toBe("literal");
        expect(fact.args[2]?.kind).toBe("literal");
        expect(typeof (fact.args[2]?.kind === "literal" ? fact.args[2].value : undefined)).toBe("number");
        expect(fact.args[3]?.kind).toBe("literal");
        return `${String(fact.args[0]?.kind === "literal" ? fact.args[0].value : "")}:${String(fact.args[1]?.kind === "literal" ? fact.args[1].value : "")}`;
      })
    );
    expect(projectionKeys.has("price:container_price")).toBe(true);
    expect(projectionKeys.has("rating:container_rating")).toBe(true);
    expect(projectionKeys.has("available:item_available")).toBe(true);
    expect(projectionKeys.has("metric:record_metric")).toBe(true);
    expect(projectionKeys.has("date:record_date")).toBe(true);
    expect(projectionKeys.has("published_at:record_date")).toBe(true);
    expect(projectionKeys.has("duration:record_duration")).toBe(true);
    expect(projectionKeys.has("relative_time:record_relative_time")).toBe(true);
    expect(projectionKeys.has("title:record_title")).toBe(true);
  });

  it("propagates all grounded observations deeply through record_owner to repeating_group and anchor record_row", () => {
    const env = buildNeutralTestEnvironment();
    const verification = verifyKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env, { rejectShadowedRules: true });
    expect(verification.ok).toBe(true);
    expect(verification.issues).toHaveLength(0);

    const makeCard = (idx: number): EnvironmentNode => ({
      ref: `card-${idx}`,
      attributes: { role: "card", label: `Record ${idx}` },
      children: [
        {
          ref: `panel-${idx}`,
          attributes: { role: "panel" },
          children: [
            {
              ref: `region-${idx}`,
              attributes: { role: "region" },
              children: [
                {
                  ref: `group-${idx}`,
                  attributes: { role: "group" },
                  children: [
                    { ref: `price-${idx}`, attributes: { role: "metric", text: "$18.50" } },
                    { ref: `rating-${idx}`, attributes: { role: "metric", text: "4.5/5" } },
                    { ref: `comments-${idx}`, attributes: { role: "metric", text: "234 comments" } },
                    { ref: `date-${idx}`, attributes: { role: "metric", text: "2026-03-15" } },
                    { ref: `duration-${idx}`, attributes: { role: "metric", text: "3d 4h 22m" } },
                    { ref: `age-${idx}`, attributes: { role: "metric", text: "3 hours ago" } },
                    { ref: `stock-${idx}`, attributes: { role: "status", text: "In stock" } }
                  ]
                }
              ]
            }
          ]
        }
      ]
    });

    const cardView: EnvironmentView = {
      settled: true,
      nodes: [makeCard(0), makeCard(1)]
    };

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const wm = ingestAndGroundView(cardView, env);

    const groupObs = (wm.observationsByPredicate.get("repeating_group") ?? []).filter(
      (obs) => obs.args[0]?.kind === "nodeId" && obs.args[0].nodeId === "view_root"
    );
    expect(groupObs).toHaveLength(2);
    const firstGroupId = groupObs[0]!.args[1]?.kind === "nodeId" ? groupObs[0]!.args[1].nodeId : "";
    const firstCardNodeId = firstGroupId.replace(/^grp_/u, "");
    expect(firstGroupId.startsWith("grp_")).toBe(true);

    const inferred = runStratifiedInference({ kb, workingMemory: wm });
    for (const ownerId of [firstGroupId, firstCardNodeId]) {
      const owner = { kind: "nodeId" as const, nodeId: ownerId };
      expect(hasDerived(inferred.derivedFacts, "container_price", [owner, { kind: "literal", value: 18.5 }, { kind: "literal", value: "USD" }])).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "container_rating", [owner, { kind: "literal", value: 4.5 }, { kind: "literal", value: 5 }])).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "record_metric", [owner, { kind: "literal", value: 234 }, { kind: "literal", value: "comment" }])).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "record_date", [owner, { kind: "literal", value: "2026-03-15" }])).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "record_duration", [owner, { kind: "literal", value: 274920 }])).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "record_relative_time", [owner, { kind: "literal", value: -10800 }])).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "item_available", [owner], "true")).toBe(true);
      expect(hasDerived(inferred.derivedFacts, "container_purchasable", [owner], "true")).toBe(true);
    }

    // Also verify paired W=2 multi-row records propagate offset-1 metrics to the group and offset-0 anchor row.
    const pairedView: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "grid-0",
          attributes: { role: "grid" },
          children: [0, 1].flatMap((idx) => [
            {
              ref: `title-row-${idx}`,
              attributes: { role: "row" },
              children: [{ ref: `title-cell-${idx}`, attributes: { role: "cell", text: `Story ${idx}` } }]
            },
            {
              ref: `meta-row-${idx}`,
              attributes: { role: "row" },
              children: [
                { ref: `pts-cell-${idx}`, attributes: { role: "cell", text: `${50 + idx} points` } },
                { ref: `age-cell-${idx}`, attributes: { role: "cell", text: "2 hours ago" } }
              ]
            }
          ])
        }
      ]
    };
    const pairedWm = ingestAndGroundView(pairedView, env);
    const pairedGroups = (pairedWm.observationsByPredicate.get("repeating_group") ?? []).filter(
      (obs) => obs.args[2]?.kind === "literal" && obs.args[2].value === "2"
    );
    expect(pairedGroups).toHaveLength(2);
    const pairedGroupId = pairedGroups[0]!.args[1]?.kind === "nodeId" ? pairedGroups[0]!.args[1].nodeId : "";
    const pairedAnchorId = pairedGroupId.replace(/^grp_/u, "");
    const pairedInferred = runStratifiedInference({ kb, workingMemory: pairedWm });

    for (const ownerId of [pairedGroupId, pairedAnchorId]) {
      const owner = { kind: "nodeId" as const, nodeId: ownerId };
      expect(hasDerived(pairedInferred.derivedFacts, "record_metric", [owner, { kind: "literal", value: 50 }, { kind: "literal", value: "point" }])).toBe(true);
      expect(hasDerived(pairedInferred.derivedFacts, "record_relative_time", [owner, { kind: "literal", value: -7200 }])).toBe(true);
    }
  });
});
