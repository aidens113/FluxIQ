import { describe, expect, it } from "vitest";
import { symbolicObservationSchema } from "@fluxiq/contracts/connections";
import type { ConceptLexiconEntry } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { groundAttributeText } from "../../grounding/index.ts";
import {
  MAX_PROSE_GROUNDING_CHARS,
  createWorkingMemoryGroundingCache,
  ingestEnvironmentView
} from "../index.ts";
import type { GroundTextInput } from "../index.ts";

function buildProseTestEnvironment() {
  return defineEnvironment({
    id: "prose-grounding-test-env",
    title: "Prose Grounding Test Environment",
    runtime: "prose-grounding-test-env",
    attributes: {
      kind: { weight: 2 },
      layer: { weight: 1 },
      role: { weight: 3 },
      label: { weight: 4 },
      text: { weight: 4 },
      title: { weight: 3 },
      tags: {}
    },
    identity: {
      idFrom: ["role", "label"]
    },
    actions: {
      read: {
        description: "Read visible content from a node.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data"
      },
      activate: {
        description: "Trigger an interactive control.",
        params: z.object({ target: environmentNodeId() })
      },
      read_list: {
        description: "Read structured list entries.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data"
      }
    },
    guidance: {
      instructions: "Inspect records and activate interactive controls."
    }
  });
}

const TEST_LEXICON: readonly ConceptLexiconEntry[] = [
  { id: "lex.submit", concept: "submit", surfaceForms: ["submit"], polarity: "positive", layer: "l1_global", evidenceGrade: "validated" },
  { id: "lex.cancel", concept: "cancel", surfaceForms: ["cancel"], polarity: "positive", layer: "l1_global", evidenceGrade: "validated" },
  { id: "lex.usd", concept: "USD", surfaceForms: ["usd"], partOfSpeech: "symbol", polarity: "positive", layer: "l1_global", evidenceGrade: "validated" }
];

function groundWithTestLexicon(input: GroundTextInput) {
  return groundAttributeText({
    nodeId: input.nodeId,
    attribute: input.attribute,
    text: input.text,
    lexicon: input.lexicon ?? TEST_LEXICON,
    stepIndex: input.stepIndex,
    observedAtMs: input.observedAtMs
  });
}

describe("working-memory ingest grounding deduplication and prose capping", () => {
  it("deduplicates phrase_concept and parsed_* across identical attribute texts on the same node while preserving node_attr and text_tokens", () => {
    const environment = buildProseTestEnvironment();
    const groundedCalls: string[] = [];

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "control-1",
          attributes: {
            role: "control",
            label: "Submit $42.50 on 2026-03-15",
            text: "Submit $42.50 on 2026-03-15",
            title: "  Submit $42.50 on 2026-03-15  "
          },
          actions: ["activate"]
        },
        {
          ref: "control-2",
          attributes: {
            role: "control",
            label: "Submit $42.50 on 2026-03-15",
            text: "Submit $42.50 on 2026-03-15"
          },
          actions: ["activate"]
        }
      ]
    };

    const state = ingestEnvironmentView({
      environment,
      view,
      lexicon: TEST_LEXICON,
      groundText: (input) => {
        groundedCalls.push(`${input.nodeId}:${input.attribute}`);
        return groundWithTestLexicon(input);
      }
    });

    for (const obs of state.observations) {
      expect(() => symbolicObservationSchema.parse(obs)).not.toThrow();
    }

    const firstNodeId = state.rootNodeIds[0]!;
    const secondNodeId = state.rootNodeIds[1]!;

    // Node 1: all three attributes have node_attr and text_tokens, but semantic observations appear only once.
    const firstNodeObs = state.observationsByNodeId.get(firstNodeId) ?? [];
    const firstNodeAttrs = firstNodeObs
      .filter((obs) => obs.predicate === "node_attr")
      .map((obs) => obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined);
    expect(firstNodeAttrs).toContain("label");
    expect(firstNodeAttrs).toContain("text");
    expect(firstNodeAttrs).toContain("title");

    const firstTextTokenAttrs = firstNodeObs
      .filter((obs) => obs.predicate === "text_tokens")
      .map((obs) => obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined)
      .sort();
    expect(firstTextTokenAttrs).toEqual(["label", "role", "text", "title"]);

    const firstConcepts = firstNodeObs.filter((obs) => obs.predicate === "phrase_concept");
    expect(firstConcepts).toHaveLength(1);
    expect(firstConcepts[0]?.args[1]).toEqual({ kind: "literal", value: "submit" });

    const firstCurrencies = firstNodeObs.filter((obs) => obs.predicate === "parsed_currency");
    expect(firstCurrencies).toHaveLength(1);
    expect(firstCurrencies[0]?.args[1]).toEqual({ kind: "literal", value: 42.5 });

    const firstDates = firstNodeObs.filter((obs) => obs.predicate === "parsed_date");
    expect(firstDates).toHaveLength(1);
    expect(firstDates[0]?.args[1]).toEqual({ kind: "literal", value: "2026-03-15" });

    // groundText ran once for label on node 1 (not re-run for text or title) and once for role.
    expect(groundedCalls.filter((entry) => entry.startsWith(`${firstNodeId}:`))).toEqual([
      `${firstNodeId}:label`,
      `${firstNodeId}:role`
    ]);

    // Node 2 is a distinct node and still receives its own single copy of semantic observations + both text_tokens.
    const secondNodeObs = state.observationsByNodeId.get(secondNodeId) ?? [];
    expect(secondNodeObs.filter((obs) => obs.predicate === "phrase_concept")).toHaveLength(1);
    expect(secondNodeObs.filter((obs) => obs.predicate === "parsed_currency")).toHaveLength(1);
    expect(secondNodeObs.filter((obs) => obs.predicate === "parsed_date")).toHaveLength(1);
    const secondTextTokenAttrs = secondNodeObs
      .filter((obs) => obs.predicate === "text_tokens")
      .map((obs) => obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined)
      .sort();
    expect(secondTextTokenAttrs).toEqual(["label", "role", "text"]);
  });

  it("skips groundText on structural enum attributes kind and layer while keeping node_attr", () => {
    const environment = buildProseTestEnvironment();
    const groundedAttrs: string[] = [];

    const state = ingestEnvironmentView({
      environment,
      lexicon: TEST_LEXICON,
      groundText: (input) => {
        groundedAttrs.push(input.attribute);
        return groundWithTestLexicon(input);
      },
      view: {
        settled: true,
        nodes: [
          {
            ref: "item-1",
            attributes: {
              kind: "submit",
              layer: "cancel",
              role: "record",
              label: "Neutral Heading"
            }
          }
        ]
      }
    });

    const nodeId = state.rootNodeIds[0]!;
    const nodeObs = state.observationsByNodeId.get(nodeId) ?? [];

    expect(groundedAttrs).toEqual(["label", "role"]);
    expect(nodeObs.filter((obs) => obs.predicate === "phrase_concept")).toHaveLength(0);

    const nodeAttrMap = new Map<string, string>();
    for (const obs of nodeObs) {
      if (
        obs.predicate === "node_attr" &&
        obs.args[1]?.kind === "literal" &&
        typeof obs.args[1].value === "string" &&
        obs.args[2]?.kind === "literal" &&
        typeof obs.args[2].value === "string"
      ) {
        nodeAttrMap.set(obs.args[1].value, obs.args[2].value);
      }
    }
    expect(nodeAttrMap.get("kind")).toBe("submit");
    expect(nodeAttrMap.get("layer")).toBe("cancel");
  });

  it("caps semantic grounding to MAX_PROSE_GROUNDING_CHARS on long read-only prose nodes while keeping full node_attr and text_tokens", () => {
    const environment = buildProseTestEnvironment();
    const prefix = "Submit 15 kg summary ";
    const padding = "filler word ".repeat(22);
    const tail = " Cancel 99 km $500 2027-08-09 unique_tail_marker";
    const longProse = `${prefix}${padding}${tail}`;
    expect(longProse.length).toBeGreaterThan(MAX_PROSE_GROUNDING_CHARS);
    expect((prefix + padding).length).toBeGreaterThan(MAX_PROSE_GROUNDING_CHARS);

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "prose-no-actions",
          attributes: {
            role: "paragraph",
            label: longProse,
            text: longProse
          }
        },
        {
          ref: "prose-read-only",
          attributes: {
            role: "paragraph",
            text: longProse
          },
          actions: ["read"]
        },
        {
          ref: "interactive-node",
          attributes: {
            role: "control",
            text: longProse
          },
          actions: ["read", "activate"]
        },
        {
          ref: "list-reader-node",
          attributes: {
            role: "list",
            text: longProse
          },
          actions: ["read_list"]
        }
      ]
    };

    const state = ingestEnvironmentView({
      environment,
      view,
      lexicon: TEST_LEXICON,
      groundText: groundWithTestLexicon
    });

    for (const obs of state.observations) {
      expect(() => symbolicObservationSchema.parse(obs)).not.toThrow();
    }

    const [noActionsId, readOnlyId, interactiveId, listReaderId] = state.rootNodeIds;

    // Both read-only prose nodes (no actions & read-only action) are capped for semantic grounding,
    // while preserving full node_attr and full text_tokens containing the tail marker.
    for (const proseNodeId of [noActionsId!, readOnlyId!]) {
      const obs = state.observationsByNodeId.get(proseNodeId) ?? [];
      const textAttrObs = obs.find(
        (entry) =>
          entry.predicate === "node_attr" &&
          entry.args[1]?.kind === "literal" &&
          entry.args[1].value === "text"
      );
      expect(textAttrObs?.args[2]).toEqual({ kind: "literal", value: longProse });

      const textTokenObs = obs.find(
        (entry) =>
          entry.predicate === "text_tokens" &&
          entry.args[1]?.kind === "literal" &&
          entry.args[1].value === "text"
      );
      expect(textTokenObs?.args[2]?.kind === "literal" ? String(textTokenObs.args[2].value) : "").toContain(
        "unique tail marker"
      );

      const concepts = obs
        .filter((entry) => entry.predicate === "phrase_concept")
        .map((entry) => entry.args[1]?.kind === "literal" ? entry.args[1].value : undefined);
      expect(concepts).toEqual(["submit"]);

      const metrics = obs
        .filter((entry) => entry.predicate === "parsed_metric")
        .map((entry) => entry.args[1]?.kind === "literal" ? entry.args[1].value : undefined);
      expect(metrics).toEqual([15]);

      expect(obs.filter((entry) => entry.predicate === "parsed_currency")).toHaveLength(0);
      expect(obs.filter((entry) => entry.predicate === "parsed_date")).toHaveLength(0);
    }

    // Duplicate long prose across label & text on noActionsId still preserves full text_tokens on label too.
    const noActionsObs = state.observationsByNodeId.get(noActionsId!) ?? [];
    const labelTokens = noActionsObs.find(
      (entry) =>
        entry.predicate === "text_tokens" &&
        entry.args[1]?.kind === "literal" &&
        entry.args[1].value === "label"
    );
    expect(labelTokens?.args[2]?.kind === "literal" ? String(labelTokens.args[2].value) : "").toContain(
      "unique tail marker"
    );

    // Interactive and read_list nodes are NOT capped: both prefix and tail semantic observations are emitted.
    for (const fullNodeId of [interactiveId!, listReaderId!]) {
      const obs = state.observationsByNodeId.get(fullNodeId) ?? [];
      const concepts = obs
        .filter((entry) => entry.predicate === "phrase_concept")
        .map((entry) => entry.args[1]?.kind === "literal" ? entry.args[1].value : undefined)
        .sort();
      expect(concepts).toEqual(["cancel", "submit"]);

      const metrics = obs
        .filter((entry) => entry.predicate === "parsed_metric")
        .map((entry) => entry.args[1]?.kind === "literal" ? entry.args[1].value : undefined)
        .sort((a, b) => Number(a) - Number(b));
      expect(metrics).toEqual([15, 99]);

      expect(obs.filter((entry) => entry.predicate === "parsed_currency")).toHaveLength(1);
      expect(obs.filter((entry) => entry.predicate === "parsed_date")).toHaveLength(1);
    }
  });

  it("supports maxSemanticChars directly in groundAttributeText while preserving full text_tokens", () => {
    const longText = `Submit 10 kg ${"plain ".repeat(45)} Cancel 80 km $250`;
    expect(longText.length).toBeGreaterThan(MAX_PROSE_GROUNDING_CHARS);

    const observations = groundAttributeText({
      nodeId: "n12345678",
      attribute: "text",
      text: longText,
      lexicon: TEST_LEXICON,
      maxSemanticChars: MAX_PROSE_GROUNDING_CHARS
    });

    const textTokens = observations.find((obs) => obs.predicate === "text_tokens");
    expect(textTokens?.args[2]?.kind === "literal" ? String(textTokens.args[2].value) : "").toContain(
      "cancel"
    );

    const concepts = observations
      .filter((obs) => obs.predicate === "phrase_concept")
      .map((obs) => obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined);
    expect(concepts).toEqual(["submit"]);

    const metrics = observations
      .filter((obs) => obs.predicate === "parsed_metric")
      .map((obs) => obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined);
    expect(metrics).toEqual([10]);
    expect(observations.filter((obs) => obs.predicate === "parsed_currency")).toHaveLength(0);
  });

  it("keeps observation count bounded on a dense view of long read-only prose abstracts", () => {
    const environment = buildProseTestEnvironment();
    const nodes: EnvironmentNode[] = [];
    const noisyTail = " Cancel 50 kg 75 km $100 2026-05-01".repeat(25);
    for (let i = 0; i < 200; i += 1) {
      const abstractText = `Abstract entry alpha${i} ${"plain ".repeat(50)}${noisyTail}`;
      nodes.push({
        ref: `abstract-${i}`,
        attributes: {
          kind: "submit",
          layer: "cancel",
          role: "prose",
          label: abstractText,
          text: abstractText
        },
        actions: ["read"]
      });
    }

    const state = ingestEnvironmentView({
      environment,
      view: { settled: true, nodes },
      lexicon: TEST_LEXICON,
      groundText: groundWithTestLexicon
    });

    // Without capping + dedup + structural skip, each node would emit 50+ concepts/metrics/currencies/dates.
    expect(state.observationsByPredicate.get("phrase_concept") ?? []).toHaveLength(0);
    expect(state.observationsByPredicate.get("parsed_metric") ?? []).toHaveLength(0);
    expect(state.observationsByPredicate.get("parsed_currency") ?? []).toHaveLength(0);
    expect(state.observationsByPredicate.get("parsed_date") ?? []).toHaveLength(0);
    // Every node still has full text_tokens for both label and text (plus role).
    expect(state.observationsByPredicate.get("text_tokens") ?? []).toHaveLength(600);
  });

  it("reuses cross-step groundingCache with bit-for-bit identical observations and 0 re-grounding on unchanged strings when stateSignature drifts", () => {
    const environment = buildProseTestEnvironment();
    const longProse = `Submit 12 kg summary ${"plain word ".repeat(24)} Cancel 99 km $420 unique_cached_tail`;
    expect(longProse.length).toBeGreaterThan(MAX_PROSE_GROUNDING_CHARS);

    const buildView = (bannerSuffix: string): EnvironmentView => {
      const nodes: EnvironmentNode[] = [
        {
          ref: "control-dup",
          attributes: {
            role: "control",
            label: "Submit $42.50 on 2026-03-15",
            text: "Submit $42.50 on 2026-03-15",
            title: "  Submit $42.50 on 2026-03-15  "
          },
          actions: ["activate"]
        },
        {
          ref: "prose-long",
          attributes: {
            role: "paragraph",
            label: longProse,
            text: longProse
          },
          actions: ["read"]
        }
      ];
      for (let i = 0; i < 48; i += 1) {
        nodes.push({
          ref: `stable-${i}`,
          attributes: {
            role: "link",
            label: `Array.prototype.method${i}()`,
            text: `Method ${i} documentation entry`
          },
          actions: ["activate"]
        });
      }
      for (let i = 0; i < 12; i += 1) {
        nodes.push({
          ref: `drifted-${i}`,
          attributes: {
            role: "banner",
            label: `Promo ${bannerSuffix} slot ${i}`,
            text: `Dynamic ${bannerSuffix} message ${i}`
          },
          actions: ["read"]
        });
      }
      return { settled: true, nodes };
    };

    const viewStep0 = buildView("v1");
    const viewStep2 = buildView("v2");
    const groundingCache = createWorkingMemoryGroundingCache();

    const step0GroundedTexts: string[] = [];
    const state0 = ingestEnvironmentView({
      environment,
      view: viewStep0,
      lexicon: TEST_LEXICON,
      groundingCache,
      viewSequence: 0,
      observedAtMs: 1_000,
      groundText: (input) => {
        step0GroundedTexts.push(`${input.attribute}:${input.text}`);
        return groundWithTestLexicon(input);
      }
    });
    expect(step0GroundedTexts.length).toBeGreaterThan(100);

    // Step 2: 50 nodes identical, 12 drifted (so stateSignature differs), different stepIndex & observedAtMs,
    // and a cloned lexicon array with identical entries.
    const step2GroundedTexts: string[] = [];
    const clonedLexicon = [...TEST_LEXICON];
    const cachedStep2 = ingestEnvironmentView({
      environment,
      view: viewStep2,
      previous: state0,
      lexicon: clonedLexicon,
      groundingCache,
      viewSequence: 2,
      observedAtMs: 5_432,
      groundText: (input) => {
        step2GroundedTexts.push(`${input.attribute}:${input.text}`);
        return groundWithTestLexicon(input);
      }
    });

    const uncachedStep2 = ingestEnvironmentView({
      environment,
      view: viewStep2,
      previous: state0,
      lexicon: TEST_LEXICON,
      viewSequence: 2,
      observedAtMs: 5_432,
      groundText: groundWithTestLexicon
    });

    expect(cachedStep2.stateSignature).not.toBe(state0.stateSignature);
    expect(cachedStep2.stateSignature).toBe(uncachedStep2.stateSignature);
    expect(cachedStep2.observations).toEqual(uncachedStep2.observations);
    expect(JSON.stringify(cachedStep2.observations)).toBe(JSON.stringify(uncachedStep2.observations));

    // Every observation carries step 2's stepIndex & observedAtMs and validates against schema.
    for (const obs of cachedStep2.observations) {
      expect(obs.stepIndex).toBe(2);
      expect(obs.observedAtMs).toBe(5_432);
      expect(() => symbolicObservationSchema.parse(obs)).not.toThrow();
    }

    // 0 groundText calls for unchanged strings: only the 12 drifted nodes' label + text (24 strings) run.
    expect(step2GroundedTexts).toHaveLength(24);
    for (const entry of step2GroundedTexts) {
      expect(entry).toContain("v2");
    }
  });

  it("invalidates groundingCache when lexicon contents change and resets on clear()", () => {
    const environment = buildProseTestEnvironment();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "btn-archive",
          attributes: { role: "control", label: "Archive item" },
          actions: ["activate"]
        }
      ]
    };

    const groundingCache = createWorkingMemoryGroundingCache();
    let groundCalls = 0;
    const trackedGround = (input: GroundTextInput) => {
      groundCalls += 1;
      return groundWithTestLexicon(input);
    };

    const s0 = ingestEnvironmentView({
      environment,
      view,
      lexicon: TEST_LEXICON,
      groundingCache,
      viewSequence: 0,
      observedAtMs: 100,
      groundText: trackedGround
    });
    expect(groundCalls).toBe(2);
    expect(s0.observationsByPredicate.get("phrase_concept") ?? []).toHaveLength(0);

    // Same lexicon -> 0 groundText calls.
    groundCalls = 0;
    const s1 = ingestEnvironmentView({
      environment,
      view,
      lexicon: TEST_LEXICON,
      groundingCache,
      viewSequence: 1,
      observedAtMs: 200,
      groundText: trackedGround
    });
    expect(groundCalls).toBe(0);
    expect(s1.observationsByPredicate.get("phrase_concept") ?? []).toHaveLength(0);

    // Updated lexicon adds "archive" -> cache clears and re-grounds, emitting phrase_concept("archive").
    const expandedLexicon: readonly ConceptLexiconEntry[] = [
      ...TEST_LEXICON,
      {
        id: "lex.archive",
        concept: "archive",
        surfaceForms: ["archive"],
        polarity: "positive",
        layer: "l1_global",
        evidenceGrade: "validated"
      }
    ];
    groundCalls = 0;
    const s2 = ingestEnvironmentView({
      environment,
      view,
      lexicon: expandedLexicon,
      groundingCache,
      viewSequence: 2,
      observedAtMs: 300,
      groundText: trackedGround
    });
    const uncachedS2 = ingestEnvironmentView({
      environment,
      view,
      lexicon: expandedLexicon,
      viewSequence: 2,
      observedAtMs: 300,
      groundText: groundWithTestLexicon
    });
    expect(groundCalls).toBe(2);
    expect(s2.observations).toEqual(uncachedS2.observations);
    expect(s2.observationsByPredicate.get("phrase_concept") ?? []).toHaveLength(1);

    // Explicit clear() forces re-grounding on next step.
    groundingCache.clear();
    groundCalls = 0;
    ingestEnvironmentView({
      environment,
      view,
      lexicon: expandedLexicon,
      groundingCache,
      viewSequence: 3,
      observedAtMs: 400,
      groundText: trackedGround
    });
    expect(groundCalls).toBe(2);
  });

  it("skips groundText on coarse structural enum attributes while preserving node_attr", () => {
    const structuralAttrs = [
      "kind",
      "layer",
      "zone",
      "listRole",
      "regionRole",
      "controlShape",
      "vBand",
      "visualRank",
      "origin"
    ] as const;
    const environment = defineEnvironment({
      id: "structural-attrs-test-env",
      title: "Structural Attrs Test Environment",
      runtime: "structural-attrs-test-env",
      attributes: {
        role: { weight: 2 },
        label: { weight: 4 },
        ...Object.fromEntries(structuralAttrs.map((name) => [name, { weight: 1 }]))
      },
      identity: { idFrom: ["role", "label"] },
      actions: {
        read: {
          description: "Read visible content from a node.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data"
        }
      },
      guidance: { instructions: "Inspect records." }
    });

    const groundedAttrs: string[] = [];
    const attrs: Record<string, string> = { role: "item", label: "Plain Title" };
    for (const name of structuralAttrs) attrs[name] = "submit";

    const state = ingestEnvironmentView({
      environment,
      lexicon: TEST_LEXICON,
      groundText: (input) => {
        groundedAttrs.push(input.attribute);
        return groundWithTestLexicon(input);
      },
      view: {
        settled: true,
        nodes: [{ ref: "node-1", attributes: attrs }]
      }
    });

    expect(groundedAttrs).toEqual(["label", "role"]);
    const nodeId = state.rootNodeIds[0]!;
    const nodeObs = state.observationsByNodeId.get(nodeId) ?? [];
    expect(nodeObs.filter((obs) => obs.predicate === "phrase_concept")).toHaveLength(0);
    for (const name of structuralAttrs) {
      expect(
        nodeObs.some(
          (obs) =>
            obs.predicate === "node_attr" &&
            obs.args[1]?.kind === "literal" &&
            obs.args[1].value === name &&
            obs.args[2]?.kind === "literal" &&
            obs.args[2].value === "submit"
        )
      ).toBe(true);
    }
  });
});
