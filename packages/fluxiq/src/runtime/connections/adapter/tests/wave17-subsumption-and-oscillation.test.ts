import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "@fluxiq/contracts/connections";
import type {
  ConceptLexiconEntry,
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput,
  RuleProvenance,
  TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { matchLexicon } from "../../grounding/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string): FactTerm => ({ kind: "variable", name });
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom });

const BASE_PROVENANCE: RuleProvenance = {
  supportCount: 10,
  distinctContextCount: 4,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 2,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: ["wave17-test"],
  logicalCounterexampleIds: [],
  source: "wave17-test"
};

function makeLexEntry(input: {
  readonly id: string;
  readonly concept: string;
  readonly surfaceForms: readonly string[];
  readonly polarity: ConceptLexiconEntry["polarity"];
  readonly layer?: ConceptLexiconEntry["layer"];
  readonly partOfSpeech?: ConceptLexiconEntry["partOfSpeech"];
  readonly negatesConcepts?: readonly string[];
  readonly source?: string;
}): ConceptLexiconEntry {
  return {
    id: input.id,
    concept: input.concept,
    surfaceForms: [...input.surfaceForms],
    polarity: input.polarity,
    partOfSpeech: input.partOfSpeech ?? "phrase",
    layer: input.layer ?? "l2_environment",
    evidenceGrade: "validated",
    matchWeight: 1,
    source: input.source ?? "curated-domain",
    ...(input.negatesConcepts !== undefined ? { negatesConcepts: [...input.negatesConcepts] } : {})
  };
}

function makeRule(params: {
  readonly id: string;
  readonly when: readonly ConditionClause[];
  readonly action: string;
  readonly target: FactTerm;
  readonly supportCount?: number;
}): TransitionRule {
  return {
    kind: "transition",
    id: params.id,
    name: params.id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      ...BASE_PROVENANCE,
      supportCount: params.supportCount ?? 10,
      specificity: params.when.length
    },
    when: [...params.when],
    do: { action: params.action, target: params.target },
    expect: [],
    safety: "reversible",
    enabled: true
  };
}

function createTestEnv() {
  return defineEnvironment({
    id: "wave17-repeat-env",
    title: "Wave 17 Repeat Guard Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      code: { weight: 4, compare: "exact" },
      label: { weight: 4, compare: "text" },
      marker: { weight: 2, compare: "exact" },
      toggleState: { weight: 2, compare: "exact" }
    },
    identity: { idFrom: ["code"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Non-repeatable reversible control activation.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: false
      },
      read: {
        description: "Passive read observation probe.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: true
      },
      read_list: {
        description: "Data extraction action returning collection rows.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label"],
        repeatable: true
      },
      next_page: {
        description: "Repeatable batch pagination control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        repeatable: true
      }
    },
    guidance: { instructions: "Operate workspace controls deterministically." },
    words: { view: "workspace", node: "item" }
  });
}

function buildKb(env: ReturnType<typeof createTestEnv>, id: string, rules: readonly TransitionRule[]) {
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
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
}

describe("wave17/same-layer longer-phrase subsumption", () => {
  it("subsumes a strictly shorter same-layer negative substring inside a longer positive phrase", () => {
    const lexicon: ConceptLexiconEntry[] = [
      ...FLUXIQ_GLOBAL_MODEL_V0.lexicon,
      makeLexEntry({
        id: "l2.pref.accept",
        concept: "cookie_accept",
        surfaceForms: ["save cookie preferences"],
        polarity: "positive",
        layer: "l2_environment"
      }),
      makeLexEntry({
        id: "l2.pref.settings",
        concept: "cookie_settings_control",
        surfaceForms: ["cookie preferences"],
        polarity: "negative",
        layer: "l2_environment",
        negatesConcepts: ["cookie_accept"]
      })
    ];

    // Without context: longer L2 phrase subsumes shorter L2 substring and blocks its negatesConcepts.
    const matchesNoCtx = matchLexicon("Save cookie preferences", lexicon);
    expect(matchesNoCtx).toContainEqual(
      expect.objectContaining({ concept: "cookie_accept", polarity: "positive" })
    );
    expect(matchesNoCtx.some((m) => m.concept === "cookie_settings_control")).toBe(false);
    expect(matchesNoCtx.some((m) => m.concept === "cookie_accept" && m.polarity === "negative")).toBe(false);
    // Cross-layer L1 curated match ("save" -> submit_form) is preserved because layer differs.
    expect(matchesNoCtx.some((m) => m.concept === "submit_form" && m.polarity === "positive")).toBe(true);

    // With context: same subsumption guarantees.
    const matchesWithCtx = matchLexicon("Save cookie preferences", lexicon, {
      role: "button",
      offeredActions: ["activate"]
    });
    expect(matchesWithCtx).toContainEqual(
      expect.objectContaining({ concept: "cookie_accept", polarity: "positive" })
    );
    expect(matchesWithCtx.some((m) => m.concept === "cookie_settings_control")).toBe(false);
    expect(matchesWithCtx.some((m) => m.concept === "cookie_accept" && m.polarity === "negative")).toBe(false);

    // Standalone shorter negative phrase is NOT subsumed and still negates cookie_accept.
    const standalone = matchLexicon("Cookie preferences", lexicon);
    expect(standalone).toContainEqual(
      expect.objectContaining({ concept: "cookie_settings_control", polarity: "negative" })
    );
    expect(standalone).toContainEqual(
      expect.objectContaining({ concept: "cookie_accept", polarity: "negative" })
    );

    // External clause negation flips the longer positive phrase while still subsuming the shorter substring.
    const externallyNegated = matchLexicon("Do not save cookie preferences", lexicon);
    expect(externallyNegated).toContainEqual(
      expect.objectContaining({ concept: "cookie_accept", polarity: "negative" })
    );
    expect(externallyNegated.some((m) => m.concept === "cookie_settings_control")).toBe(false);
  });

  it("keeps negatesConcepts working whenever the negative phrase is not a strict substring of the positive phrase", () => {
    const lexicon: ConceptLexiconEntry[] = [
      ...FLUXIQ_GLOBAL_MODEL_V0.lexicon,
      makeLexEntry({
        id: "l1.test.more_filters",
        concept: "filter_expansion",
        surfaceForms: ["more filters"],
        polarity: "negative",
        layer: "l1_global",
        source: "oewn-curated",
        negatesConcepts: ["next_batch"]
      }),
      makeLexEntry({
        id: "l1.test.do_not_accept",
        concept: "decline_action",
        surfaceForms: ["do not accept"],
        polarity: "negative",
        layer: "l1_global",
        source: "oewn-curated",
        negatesConcepts: ["approve_item"]
      })
    ];

    const outOfStock = matchLexicon("Out of stock", lexicon);
    expect(outOfStock).toContainEqual(expect.objectContaining({ concept: "unavailable", polarity: "negative" }));
    expect(outOfStock).toContainEqual(expect.objectContaining({ concept: "available", polarity: "negative" }));
    expect(outOfStock.some((m) => m.concept === "available" && m.polarity === "positive")).toBe(false);

    const inStock = matchLexicon("In stock", lexicon);
    expect(inStock).toContainEqual(expect.objectContaining({ concept: "available", polarity: "positive" }));
    expect(inStock.some((m) => m.concept === "unavailable")).toBe(false);

    const moreFilters = matchLexicon("More filters", lexicon);
    expect(moreFilters).toContainEqual(expect.objectContaining({ concept: "filter_expansion", polarity: "negative" }));
    expect(moreFilters).toContainEqual(expect.objectContaining({ concept: "next_batch", polarity: "negative" }));
    expect(moreFilters.some((m) => m.concept === "next_batch" && m.polarity !== "negative")).toBe(false);

    const doNotAccept = matchLexicon("Do not accept", lexicon);
    expect(doNotAccept).toContainEqual(expect.objectContaining({ concept: "decline_action", polarity: "negative" }));
    expect(doNotAccept).toContainEqual(expect.objectContaining({ concept: "approve_item", polarity: "negative" }));
    expect(doNotAccept.some((m) => m.concept === "approve_item" && m.polarity === "positive")).toBe(false);

    const notAvailable = matchLexicon("Not available", lexicon);
    expect(notAvailable).toContainEqual(expect.objectContaining({ concept: "unavailable", polarity: "negative" }));
    expect(notAvailable).toContainEqual(expect.objectContaining({ concept: "available", polarity: "negative" }));
    expect(notAvailable.some((m) => m.concept === "available" && m.polarity === "positive")).toBe(false);
  });

  it("does not subsume equal-length overlapping entries or contiguous tokens inside a gapped phrase", () => {
    const lexicon: ConceptLexiconEntry[] = [
      ...FLUXIQ_GLOBAL_MODEL_V0.lexicon,
      makeLexEntry({
        id: "l2.alpha",
        concept: "alpha_concept",
        surfaceForms: ["alpha beta"],
        polarity: "positive",
        layer: "l2_environment"
      }),
      makeLexEntry({
        id: "l2.beta",
        concept: "beta_concept",
        surfaceForms: ["alpha beta"],
        polarity: "negative",
        layer: "l2_environment"
      }),
      makeLexEntry({
        id: "l1.l2.overlap.l1",
        concept: "l1_whole",
        surfaceForms: ["gamma delta"],
        polarity: "positive",
        layer: "l1_global",
        source: "oewn-curated",
        negatesConcepts: ["l1_part"]
      }),
      makeLexEntry({
        id: "l1.l2.overlap.l2",
        concept: "l2_whole",
        surfaceForms: ["gamma delta"],
        polarity: "positive",
        layer: "l2_environment"
      }),
      makeLexEntry({
        id: "l1.l2.overlap.sub",
        concept: "l1_part",
        surfaceForms: ["delta"],
        polarity: "neutral",
        layer: "l1_global",
        source: "oewn-curated"
      }),
      makeLexEntry({
        id: "l2.save-and-close",
        concept: "consent_confirm",
        surfaceForms: ["save & close"],
        polarity: "positive",
        layer: "l2_environment"
      }),
      makeLexEntry({
        id: "l2.submit-save",
        concept: "submit_form",
        surfaceForms: ["save"],
        polarity: "positive",
        layer: "l2_environment"
      })
    ];

    // Equal-length entries on the exact same span both remain emitted.
    const equalLen = matchLexicon("alpha beta", lexicon);
    expect(equalLen).toContainEqual(expect.objectContaining({ concept: "alpha_concept", polarity: "positive" }));
    expect(equalLen).toContainEqual(expect.objectContaining({ concept: "beta_concept", polarity: "negative" }));

    // Even when L2 outranks L1 on the same span "gamma delta", L1 "gamma delta" still subsumes conflicting L1 "delta".
    const multiLayerSpan = matchLexicon("gamma delta", lexicon);
    expect(multiLayerSpan).toContainEqual(expect.objectContaining({ concept: "l2_whole" }));
    expect(multiLayerSpan).toContainEqual(expect.objectContaining({ concept: "l1_whole" }));
    expect(multiLayerSpan.some((m) => m.concept === "l1_part" && m.polarity === "neutral")).toBe(false);

    // Independent non-conflicting same-layer concepts ("Save & Close" vs "save") both remain emitted.
    const independentConcepts = matchLexicon("Save & Close", lexicon);
    expect(independentConcepts).toContainEqual(expect.objectContaining({ concept: "consent_confirm", polarity: "positive" }));
    expect(independentConcepts).toContainEqual(expect.objectContaining({ concept: "submit_form", polarity: "positive" }));

    // Gapped "add to basket" matching "Add unavailable to basket" must NOT subsume "unavailable".
    const gapped = matchLexicon("Add unavailable to basket", lexicon);
    expect(gapped).toContainEqual(expect.objectContaining({ concept: "add_to_cart", polarity: "positive" }));
    expect(gapped).toContainEqual(expect.objectContaining({ concept: "unavailable", polarity: "negative" }));
    expect(gapped).toContainEqual(expect.objectContaining({ concept: "available", polarity: "negative" }));
  });
});

describe("wave17/L1 next_batch negation across V0 and V1", () => {
  const nonBatchPhrases = [
    "More info",
    "More information",
    "More details",
    "Learn more",
    "Read more",
    "View details",
    "More about",
    "More options"
  ];
  const paginationPhrases = [
    "More",
    "Show more",
    "Load more",
    "More items",
    "More results",
    "Next batch",
    "Older"
  ];

  it("negates next_batch and suppresses bare 'more' on all 8 non-batch phrases in both V0 and V1", () => {
    const parsedV1 = knowledgePackSchema.parse(FLUXIQ_GLOBAL_MODEL_V1);
    expect(parsedV1.digest).toBe(computeKnowledgePackDigest(parsedV1));
    expect(parsedV1.metadata?.lexiconCount).toBe(parsedV1.lexicon.length);

    for (const [label, lexicon] of [
      ["V0", FLUXIQ_GLOBAL_MODEL_V0.lexicon] as const,
      ["V1", FLUXIQ_GLOBAL_MODEL_V1.lexicon] as const
    ]) {
      for (const phrase of nonBatchPhrases) {
        const matches = matchLexicon(phrase, lexicon);
        expect(
          matches.some((m) => m.concept === "next_batch" && m.polarity !== "negative"),
          `${label} "${phrase}" must not emit non-negative next_batch`
        ).toBe(false);
        expect(
          matches.some((m) => m.concept === "next_batch" && m.polarity === "negative"),
          `${label} "${phrase}" must emit negative next_batch`
        ).toBe(true);
        expect(
          matches.some((m) => m.concept === "non_batch_more" && m.polarity === "negative"),
          `${label} "${phrase}" must emit non_batch_more:negative`
        ).toBe(true);
      }

      for (const phrase of ["More details", "Learn more", "Read more", "View details"]) {
        expect(
          matchLexicon(phrase, lexicon).some((m) => m.concept === "open_item" && m.polarity === "neutral"),
          `${label} "${phrase}" must still match open_item:neutral`
        ).toBe(true);
      }

      for (const phrase of paginationPhrases) {
        const matches = matchLexicon(phrase, lexicon);
        expect(
          matches.some((m) => m.concept === "next_batch" && m.polarity === "neutral"),
          `${label} "${phrase}" must still match next_batch:neutral`
        ).toBe(true);
        expect(
          matches.some((m) => m.concept === "next_batch" && m.polarity === "negative"),
          `${label} "${phrase}" must not negate next_batch`
        ).toBe(false);
      }
    }
  });
});

describe("wave17/non-contiguous no-progress oscillation guard", () => {
  it("refuses A -> B -> A -> B -> read:X -> A/B oscillation even with changing states and passive probe data", () => {
    const env = createTestEnv();

    for (const probeData of [undefined, { text: "ambient summary" }] as const) {
      const guard = createSymbolicRepeatGuard();
      guard.record({ stepIndex: 0, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "s0", afterStateSignature: "s1" });
      guard.record({ stepIndex: 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "s1", afterStateSignature: "s2" });
      guard.record({ stepIndex: 2, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "s2", afterStateSignature: "s3" });
      guard.record({ stepIndex: 3, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "s3", afterStateSignature: "s4" });
      guard.record({
        stepIndex: 4,
        action: "read",
        targetNodeId: "x",
        params: {},
        beforeStateSignature: "s4",
        afterStateSignature: "s4",
        ...(probeData !== undefined ? { dataReturned: probeData } : {})
      });

      const refuseA = guard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "s4" });
      expect(refuseA.allowed).toBe(false);
      if (!refuseA.allowed) expect(refuseA.code).toBe("short_cycle_detected");

      // A passive read probe on a fresh target is not blocked by the multi-target oscillation rule.
      expect(
        guard.check({ environment: env, action: "read", targetNodeId: "y", params: {}, stateSignature: "s4" }).allowed
      ).toBe(true);

      // Even if a full cycle A, B, A, B, read:X, A, B was already recorded, both A and B are refused.
      guard.record({ stepIndex: 5, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "s4", afterStateSignature: "s5" });
      guard.record({ stepIndex: 6, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "s5", afterStateSignature: "s6" });

      const refuseAAfter7 = guard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "s6" });
      expect(refuseAAfter7.allowed).toBe(false);
      if (!refuseAAfter7.allowed) expect(refuseAAfter7.code).toBe("short_cycle_detected");

      const refuseBAfter7 = guard.check({ environment: env, action: "activate", targetNodeId: "b", params: {}, stateSignature: "s6" });
      expect(refuseBAfter7.allowed).toBe(false);
      if (!refuseBAfter7.allowed) expect(refuseBAfter7.code).toBe("short_cycle_detected");
    }
  });

  it("refuses non-alternating multi-target repeats once the same non-repeatable key has 3+ no-progress attempts", () => {
    const env = createTestEnv();
    const guard = createSymbolicRepeatGuard();

    const seq = [
      { target: "a", from: "s0", to: "s1" },
      { target: "b", from: "s1", to: "s2" },
      { target: "c", from: "s2", to: "s3" },
      { target: "a", from: "s3", to: "s4" },
      { target: "d", from: "s4", to: "s5" },
      { target: "b", from: "s5", to: "s6" }
    ];
    seq.forEach((step, idx) => {
      guard.record({
        stepIndex: idx,
        action: "activate",
        targetNodeId: step.target,
        params: {},
        beforeStateSignature: step.from,
        afterStateSignature: step.to
      });
    });

    // Only 2 prior attempts of "a": still allowed.
    expect(guard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "s6" }).allowed).toBe(true);

    // 3rd attempt recorded, interspersed with a passive read probe.
    guard.record({ stepIndex: 6, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "s6", afterStateSignature: "s7" });
    guard.record({ stepIndex: 7, action: "read", targetNodeId: "x", params: {}, beforeStateSignature: "s7", afterStateSignature: "s7" });

    // 4th attempt (with 3 prior no-progress attempts) is refused with short_cycle_detected.
    const refused = guard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "s7" });
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.code).toBe("short_cycle_detected");
      expect(refused.priorStepIndex).toBe(0);
      expect(refused.reason).toContain("non-contiguous no-progress repeat");
    }

    // Untried target "e" remains allowed.
    expect(guard.check({ environment: env, action: "activate", targetNodeId: "e", params: {}, stateSignature: "s7" }).allowed).toBe(true);
  });

  it("allows repeatable actions, genuine data progress resets, and visitedItemIds growth", () => {
    const env = createTestEnv();

    // Repeatable actions (read_list, next_page) remain allowed after 3+ attempts.
    const repeatableGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 4; i += 1) {
      repeatableGuard.record({
        stepIndex: i * 2,
        action: "read_list",
        targetNodeId: "grid",
        params: {},
        beforeStateSignature: `p${String(i)}`,
        afterStateSignature: `p${String(i)}`
      });
      repeatableGuard.record({
        stepIndex: i * 2 + 1,
        action: "next_page",
        targetNodeId: "next_btn",
        params: {},
        beforeStateSignature: `p${String(i)}`,
        afterStateSignature: `p${String(i + 1)}`
      });
    }
    expect(repeatableGuard.check({ environment: env, action: "read_list", targetNodeId: "grid", params: {}, stateSignature: "p4" }).allowed).toBe(true);
    expect(repeatableGuard.check({ environment: env, action: "next_page", targetNodeId: "next_btn", params: {}, stateSignature: "p4" }).allowed).toBe(true);

    // Data progress from read_list resets the no-progress count for non-repeatable actions.
    const dataProgressGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 3; i += 1) {
      const base = i * 3;
      dataProgressGuard.record({ stepIndex: base, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: `d${String(base)}`, afterStateSignature: `d${String(base + 1)}` });
      dataProgressGuard.record({ stepIndex: base + 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: `d${String(base + 1)}`, afterStateSignature: `d${String(base + 2)}` });
      dataProgressGuard.record({ stepIndex: base + 2, action: "read_list", targetNodeId: "grid", params: {}, beforeStateSignature: `d${String(base + 2)}`, afterStateSignature: `d${String(base + 2)}`, dataReturned: { rows: [{ id: i }] } });
    }
    expect(dataProgressGuard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "d9" }).allowed).toBe(true);

    // Stale visitedItemIds after a dataReturned step without visitedItemIds does not keep resetting forever.
    const visitedGuard = createSymbolicRepeatGuard();
    visitedGuard.record({ stepIndex: 0, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "v0", afterStateSignature: "v1", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "v1", afterStateSignature: "v2", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 2, action: "read_list", targetNodeId: "grid", params: {}, beforeStateSignature: "v2", afterStateSignature: "v2", dataReturned: { rows: [{ id: 1 }] } });
    visitedGuard.record({ stepIndex: 3, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "v2", afterStateSignature: "v3", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 4, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "v3", afterStateSignature: "v4", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 5, action: "activate", targetNodeId: "c", params: {}, beforeStateSignature: "v4", afterStateSignature: "v5", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 6, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "v5", afterStateSignature: "v6", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 7, action: "activate", targetNodeId: "d", params: {}, beforeStateSignature: "v6", afterStateSignature: "v7", visitedItemIds: new Set(["item_1"]) });
    visitedGuard.record({ stepIndex: 8, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "v7", afterStateSignature: "v8", visitedItemIds: new Set(["item_1"]) });

    expect(
      visitedGuard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "v8", visitedItemIds: new Set(["item_1"]) }).allowed
    ).toBe(false);
    // Growing visitedItemIds unlocks "a".
    expect(
      visitedGuard.check({ environment: env, action: "activate", targetNodeId: "a", params: {}, stateSignature: "v8", visitedItemIds: new Set(["item_1", "item_2"]) }).allowed
    ).toBe(true);
  });

  it("breaks an A -> B -> A -> B -> read:X oscillation in runSymbolicFluxNode and falls through to candidate C", async () => {
    const env = createTestEnv();
    const kb = buildKb(env, "fluxiq.test.wave17.oscillation-read-probe", [
      makeRule({
        id: "r_toggle_a",
        when: [
          clause(atom("node_attr", v("N"), lit("toggleState"), lit("ready_a"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 50
      }),
      makeRule({
        id: "r_toggle_b",
        when: [
          clause(atom("node_attr", v("N"), lit("toggleState"), lit("ready_b"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 40
      }),
      makeRule({
        id: "r_candidate_c",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("gamma"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 10
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_wave17_resolved",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("done"), lit("yes")))]
    };

    const makeView = (tick: number, active: "a" | "b", done: boolean): EnvironmentView => ({
      settled: true,
      context: { tick: String(tick), ...(done ? { done: "yes" } : {}) },
      nodes: [
        {
          ref: "ref_a",
          attributes: { role: "control", code: "alpha", label: "Control A", marker: "alpha", toggleState: active === "a" ? "ready_a" : "idle" },
          actions: ["activate"]
        },
        {
          ref: "ref_b",
          attributes: { role: "control", code: "beta", label: "Control B", marker: "beta", toggleState: active === "b" ? "ready_b" : "idle" },
          actions: ["activate"]
        },
        {
          ref: "ref_c",
          attributes: { role: "control", code: "gamma", label: "Control C", marker: "gamma", toggleState: "idle" },
          actions: ["activate"]
        },
        {
          ref: "ref_x",
          attributes: { role: "region", code: "probe_x", label: "Summary X", marker: "probe" },
          actions: ["read"]
        }
      ]
    });

    const guard = createSymbolicRepeatGuard();
    const initialView = makeView(0, "a", false);
    let current = initialView;
    const dispatchedRefs: string[] = [];
    const actionsRun: string[] = [];
    let tick = 0;

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      repeatGuard: guard,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        actionsRun.push(req.action);
        tick += 1;
        if (req.action === "read" && req.targetRef === "ref_x") {
          return { ok: true, data: { text: "ambient summary" }, view: current };
        }
        if (req.targetRef === "ref_a") {
          current = makeView(tick, "b", false);
          return { ok: true, view: current };
        }
        if (req.targetRef === "ref_b") {
          current = makeView(tick, "a", false);
          return { ok: true, view: current };
        }
        if (req.targetRef === "ref_c") {
          current = makeView(tick, "a", true);
          return { ok: true, view: current };
        }
        return { ok: false, error: `Unexpected target ${String(req.targetRef)}` };
      },
      options: { offlineEngine: false, recordings: false }
    });

    // Also test a live A -> B -> A -> B -> read:X -> A sequence via runSymbolicFluxNode using pre-recorded read probe.
    expect(outcome.status).toBe("achieved");
    expect(outcome.endingCode).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_a", "ref_b", "ref_a", "ref_b", "ref_c"]);
    expect(actionsRun).toEqual(["activate", "activate", "activate", "activate", "activate"]);

    // Verify driver refuses A after an intervening passive read:X probe when no fallback C exists.
    const guard2 = createSymbolicRepeatGuard();
    let stepNum = 0;
    const dispatched2: string[] = [];
    const viewNoC = (t: number, active: "a" | "b"): EnvironmentView => ({
      settled: true,
      context: { tick: String(t) },
      nodes: [
        { ref: "ref_a", attributes: { role: "control", code: "alpha", label: "Control A", toggleState: active === "a" ? "ready_a" : "idle" }, actions: ["activate"] },
        { ref: "ref_b", attributes: { role: "control", code: "beta", label: "Control B", toggleState: active === "b" ? "ready_b" : "idle" }, actions: ["activate"] },
        { ref: "ref_x", attributes: { role: "region", code: "probe_x", label: "Summary X" }, actions: ["read"] }
      ]
    });
    let current2 = viewNoC(0, "a");
    const kbNoC = buildKb(env, "fluxiq.test.wave17.oscillation-no-c", [
      makeRule({
        id: "r_only_a",
        when: [
          clause(atom("node_attr", v("N"), lit("toggleState"), lit("ready_a"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 50
      }),
      makeRule({
        id: "r_only_b",
        when: [
          clause(atom("node_attr", v("N"), lit("toggleState"), lit("ready_b"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 40
      })
    ]);
    const outcome2 = await runSymbolicFluxNode({
      environment: env,
      kb: kbNoC,
      goal,
      repeatGuard: guard2,
      getView: () => current2,
      dispatch: (req) => {
        dispatched2.push(`${req.action}:${req.targetRef ?? ""}`);
        stepNum += 1;
        if (req.action === "read") {
          return { ok: true, data: { text: "probe" }, view: current2 };
        }
        if (req.targetRef === "ref_a") {
          current2 = viewNoC(stepNum, "b");
          return { ok: true, view: current2 };
        }
        current2 = viewNoC(stepNum, "a");
        return { ok: true, view: current2 };
      },
      options: { offlineEngine: false, recordings: false }
    });
    expect(outcome2.status).toBe("failed");
    expect(outcome2.endingCode).toBe("short_cycle_detected");
    expect(dispatched2.filter((s) => s.startsWith("activate:"))).toEqual([
      "activate:ref_a",
      "activate:ref_b",
      "activate:ref_a",
      "activate:ref_b"
    ]);
  });
});
