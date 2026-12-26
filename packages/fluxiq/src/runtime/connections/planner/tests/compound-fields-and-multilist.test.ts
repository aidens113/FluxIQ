import { describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { buildFieldAliasIndex } from "../constraints.ts";
import { extractAndShapeRecords, resolveRecordFieldValue } from "../extraction-engine.ts";
import {
  MAX_SAME_VIEW_LIST_READS,
  decideNextSymbolicStep,
  evaluateGoalSatisfaction,
  getNextBatchSuppressionReason,
  runSymbolicBenchmarkLoop
} from "../index.ts";
import { atom, clause, lit, makePack, makeTrans, v } from "./end-to-end-fixture.ts";

function createNeutralEnv(): Environment {
  return defineEnvironment({
    id: "compound-multilist-test-env",
    title: "Compound Fields and Multi-List Neutral Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      read_list: {
        description: "Read structured items from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "text"],
        explorable: true,
        repeatable: true
      }
    },
    guidance: { instructions: "Operate controls and read structured collections." },
    words: { view: "screen", node: "item" }
  });
}

function buildKb(env: Environment) {
  return compileKnowledgeBase(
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
          "read_only",
          { supportCount: 20 }
        ),
        makeTrans(
          "l2.next-batch",
          [
            clause(atom("active_goal_kind", lit("extract_data"))),
            clause(atom("phrase_concept", v("ctrl", "nodeId"), lit("next_batch"), lit("neutral"))),
            clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
          ],
          "activate",
          v("ctrl", "nodeId"),
          "read_only",
          { supportCount: 2 }
        )
      ])
    ],
    env
  );
}

describe("compound/camelCase field matching and utility-class Tier-4 fallbacks", () => {
  const env = createNeutralEnv();
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
  const aliasIndex = buildFieldAliasIndex({ kb });

  it("matches Tailwind opaque column keys for title, author, date, and url", () => {
    const linkedRecord = {
      "flex_flex-1_font-semibold_span": "Dan Goodin",
      "flex_flex-1_font-semibold_a": "Major kernel vulnerability patched",
      "flex_flex-1_font-semibold_a_url": "https://example.org/stories/kernel-patch",
      "flex_flex-1_time": "12/18/2026"
    };
    expect(resolveRecordFieldValue(linkedRecord, "title", aliasIndex)).toEqual({
      found: true,
      key: "flex_flex-1_font-semibold_a",
      value: "Major kernel vulnerability patched"
    });
    expect(resolveRecordFieldValue(linkedRecord, "author", aliasIndex)).toEqual({
      found: true,
      key: "flex_flex-1_font-semibold_span",
      value: "Dan Goodin"
    });
    expect(resolveRecordFieldValue(linkedRecord, "date", aliasIndex)).toEqual({
      found: true,
      key: "flex_flex-1_time",
      value: "12/18/2026"
    });
    expect(resolveRecordFieldValue(linkedRecord, "url", aliasIndex)).toEqual({
      found: true,
      key: "flex_flex-1_font-semibold_a_url",
      value: "https://example.org/stories/kernel-patch"
    });

    // Also works when headline anchor lacks a companion URL and ignores non-person UI phrases.
    const unlinkedRecord = {
      "flex_flex-1_a": "Headline Without Companion URL",
      "flex_badge_1_span": "Read More",
      "flex_badge_2_span": "Latest News",
      "flex_meta_span": "Mary Ann Smith",
      "flex_flex-1_time": "12/18/2026"
    };
    expect(resolveRecordFieldValue(unlinkedRecord, "title", aliasIndex).value).toBe(
      "Headline Without Companion URL"
    );
    expect(resolveRecordFieldValue(unlinkedRecord, "author", aliasIndex).value).toBe("Mary Ann Smith");
    expect(resolveRecordFieldValue(unlinkedRecord, "postedBy", aliasIndex).value).toBe("Mary Ann Smith");
    expect(resolveRecordFieldValue(unlinkedRecord, "publisher", aliasIndex).value).toBe("Mary Ann Smith");

    // Never steals primary title as author even when title looks like a person name.
    expect(
      resolveRecordFieldValue(
        {
          "flex_flex-1_a": "Ada Lovelace",
          "flex_flex-1_a_url": "https://example.org/posts/ada",
          "flex_flex-1_time": "12/18/2026",
          "flex_badge_span": "December 2026"
        },
        "author",
        aliasIndex
      ).found
    ).toBe(false);

    // Projects cleanly across multiple rows.
    const shaped = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "author", "date", "url"] },
      payloads: [
        [
          linkedRecord,
          {
            "flex_flex-1_font-semibold_span": "John F. Kennedy",
            "flex_flex-1_font-semibold_a": "Orbital milestone summary",
            "flex_flex-1_font-semibold_a_url": "https://example.org/stories/orbital",
            "flex_flex-1_time": "12/19/2026"
          }
        ]
      ],
      kb
    });
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([
      {
        title: "Major kernel vulnerability patched",
        author: "Dan Goodin",
        date: "12/18/2026",
        url: "https://example.org/stories/kernel-patch"
      },
      {
        title: "Orbital milestone summary",
        author: "John F. Kennedy",
        date: "12/19/2026",
        url: "https://example.org/stories/orbital"
      }
    ]);
  });

  it("decomposes camelCase/hyphenated compound fields and matches phrases, head nouns, synopsis, version, and IDs", () => {
    const repoRow = {
      title: "org/runtime-engine",
      stars: "12,345",
      meta: "TypeScript · 1,234 forks · 123 stars today",
      summary_text: "A compact deterministic execution engine with clear semantics.",
      tag: "v0.14.2"
    };
    expect(resolveRecordFieldValue(repoRow, "starsToday", aliasIndex)).toEqual({
      found: true,
      key: "meta",
      value: "123 stars today"
    });
    expect(resolveRecordFieldValue({ meta: "stars today: 45" }, "starsToday", aliasIndex).value).toBe(
      "stars today: 45"
    );
    expect(resolveRecordFieldValue(repoRow, "synopsis", aliasIndex).value).toBe(
      "A compact deterministic execution engine with clear semantics."
    );
    expect(resolveRecordFieldValue(repoRow, "excerpt", aliasIndex).value).toBe(
      "A compact deterministic execution engine with clear semantics."
    );
    expect(resolveRecordFieldValue(repoRow, "overview", aliasIndex).value).toBe(
      "A compact deterministic execution engine with clear semantics."
    );
    expect(resolveRecordFieldValue(repoRow, "summary", aliasIndex).value).toBe(
      "A compact deterministic execution engine with clear semantics."
    );
    expect(resolveRecordFieldValue(repoRow, "description", aliasIndex).value).toBe(
      "A compact deterministic execution engine with clear semantics."
    );
    expect(resolveRecordFieldValue(repoRow, "version", aliasIndex).value).toBe("v0.14.2");
    expect(resolveRecordFieldValue({ col_0: "Released 1.2.3-rc.1" }, "version", aliasIndex).value).toBe(
      "1.2.3-rc.1"
    );
    expect(resolveRecordFieldValue({ col_0: "12.18.2026" }, "version", aliasIndex).found).toBe(false);

    // postedBy vs importedBy
    expect(
      resolveRecordFieldValue(
        { title: "Release Note", subline: "posted by alice • 2 hours ago" },
        "postedBy",
        aliasIndex
      ).value
    ).toBe("alice");
    expect(
      resolveRecordFieldValue(
        { title: "net/http", author: "Dan Goodin", meta: "Imported by 450" },
        "importedBy",
        aliasIndex
      ).value
    ).toBe("Imported by 450");

    // Head-noun matching for functionName & packagePath (exact key wins when present).
    expect(
      resolveRecordFieldValue({ title: "fmt.Println", detail: "Writes line" }, "functionName", aliasIndex).value
    ).toBe("fmt.Println");
    expect(
      resolveRecordFieldValue(
        { function_name: "Printf", title: "Package Doc" },
        "functionName",
        aliasIndex
      ).value
    ).toBe("Printf");
    expect(
      resolveRecordFieldValue({ title: "net/http", detail: "HTTP helpers" }, "packagePath", aliasIndex).value
    ).toBe("net/http");
    expect(
      resolveRecordFieldValue({ "package-path": "encoding/json", title: "JSON" }, "packagePath", aliasIndex).value
    ).toBe("encoding/json");

    // Identifiers & *Number fields
    expect(
      resolveRecordFieldValue({ col_0: "9.12. Request Methods" }, "sectionNumber", aliasIndex).value
    ).toBe("9.12.");
    expect(
      resolveRecordFieldValue({ col_0: "9.1", col_1: "Safe Methods" }, "sectionNumber", aliasIndex).value
    ).toBe("9.1");
    expect(
      resolveRecordFieldValue({ col_0: "Section 9.1 Overview" }, "sectionNumber", aliasIndex).value
    ).toBe("Section 9.1");
    expect(
      resolveRecordFieldValue({ col_0: "RFC 9110", title: "HTTP Semantics" }, "rfcNumber", aliasIndex).value
    ).toBe("RFC 9110");
    expect(resolveRecordFieldValue({ col_0: "#42", title: "Bug fix" }, "id", aliasIndex).value).toBe("#42");
    expect(resolveRecordFieldValue({ col_0: "Oct 6", col_1: "org/repo" }, "id", aliasIndex).found).toBe(false);

    // Compound date prefix beats unrelated date column.
    expect(
      resolveRecordFieldValue(
        { updated_at: "Oct 1, 2026", col_meta: "Released Oct 6, 2026" },
        "releaseDate",
        aliasIndex
      ).value
    ).toBe("Released Oct 6, 2026");
    expect(
      resolveRecordFieldValue(
        { updated_at: "Oct 1, 2026", col_meta: "Published 2026-11-10" },
        "publishDate",
        aliasIndex
      ).value
    ).toBe("Published 2026-11-10");
  });

  it("resolves rationale/citation prose aliases, plural-paren _s column suffixes, and utility-CSS abbreviated counts", () => {
    // 1. Prose/rationale/citation/reason/motivation alias family.
    const prizeRow = {
      year: "1901",
      laureate: "Wilhelm Röntgen",
      citation: "in recognition of the extraordinary services rendered by the discovery of the remarkable rays"
    };
    expect(resolveRecordFieldValue(prizeRow, "rationale", aliasIndex)).toEqual({
      found: true,
      key: "citation",
      value: "in recognition of the extraordinary services rendered by the discovery of the remarkable rays"
    });
    expect(resolveRecordFieldValue(prizeRow, "reason", aliasIndex).key).toBe("citation");
    expect(resolveRecordFieldValue(prizeRow, "motivation", aliasIndex).key).toBe("citation");
    expect(
      resolveRecordFieldValue(
        { title: "Award Entry", rationale: "For foundational theoretical discoveries in wave mechanics." },
        "citation",
        aliasIndex
      ).key
    ).toBe("rationale");
    // Prefers citation over generic description when both are present and rationale is requested.
    expect(
      resolveRecordFieldValue(
        {
          title: "Marie Curie",
          description: "Physicist and chemist who pioneered radioactivity research.",
          citation: "in recognition of services to the advancement of chemistry"
        },
        "rationale",
        aliasIndex
      ).key
    ).toBe("citation");
    // Also falls back to unnamed prose column when rationale is requested on opaque cards.
    expect(
      resolveRecordFieldValue(
        {
          title: "Grant Award 42",
          col_body: "Awarded for advancing deterministic verification across large structured tables."
        },
        "rationale",
        aliasIndex
      ).key
    ).toBe("col_body");

    // 2. Trailing parenthetical plural _s / (s) suffix normalization.
    expect(
      resolveRecordFieldValue({ name: "Guardian", combat_level_s: "126", base_combat_level: "99" }, "combatLevel", aliasIndex)
    ).toEqual({
      found: true,
      key: "combat_level_s",
      value: "126"
    });
    expect(
      resolveRecordFieldValue({ name: "Guardian", "Combat level(s)": "126" }, "combatLevel", aliasIndex)
    ).toEqual({
      found: true,
      key: "Combat level(s)",
      value: "126"
    });
    expect(resolveRecordFieldValue({ author_s: "Ada Lovelace, Charles Babbage" }, "author", aliasIndex)).toEqual({
      found: true,
      key: "author_s",
      value: "Ada Lovelace, Charles Babbage"
    });
    expect(resolveRecordFieldValue({ item_s: "Copper Ingot" }, "item", aliasIndex)).toEqual({
      found: true,
      key: "item_s",
      value: "Copper Ingot"
    });
    // Exact non-plural key always wins over _s key regardless of insertion order.
    expect(
      resolveRecordFieldValue({ combat_level_s: "126", combat_level: "110" }, "combatLevel", aliasIndex)
    ).toEqual({
      found: true,
      key: "combat_level",
      value: "110"
    });

    // 3. Tier-4 abbreviated-count fallback on utility-CSS cards.
    const utilityCard = {
      "card-surface_title_a": "Render Boost Pack",
      "card-surface_title_a_url": "https://example.org/projects/render-boost",
      "card-surface_desc_p": "Improves frame pacing and reduces memory overhead across scenes.",
      "card-surface_gap-x-3_font-medium": "266.7K",
      "card-surface_updated_time": "2 days ago"
    };
    expect(resolveRecordFieldValue(utilityCard, "downloads", aliasIndex)).toEqual({
      found: true,
      key: "card-surface_gap-x-3_font-medium",
      value: "266.7K"
    });
    expect(resolveRecordFieldValue({ "flex_font-medium": "1.2M" }, "views", aliasIndex)).toEqual({
      found: true,
      key: "flex_font-medium",
      value: "1.2M"
    });
    expect(resolveRecordFieldValue({ "flex_font-medium": "3,850" }, "reviews", aliasIndex)).toEqual({
      found: true,
      key: "flex_font-medium",
      value: "3,850"
    });
    expect(
      resolveRecordFieldValue({ "flex_font-medium": "3,850 downloads" }, "downloads", aliasIndex)
    ).toEqual({
      found: true,
      key: "flex_font-medium",
      value: "3,850 downloads"
    });
    // Rejects currency, durations, years, and conflicting named count columns.
    expect(
      resolveRecordFieldValue(
        {
          title: "Bundle Alpha",
          "flex_price": "$1,500",
          "flex_duration": "15m",
          "flex_year": "2026",
          stars: "12.4K"
        },
        "downloads",
        aliasIndex
      ).found
    ).toBe(false);

    // End-to-end shaping with utility-CSS cards + numeric threshold on abbreviated counts.
    const shaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title", "downloads", "url"],
        filter: {
          kind: "predicate",
          field: "downloads",
          operator: "gte",
          value: { kind: "literal", value: 100000 },
          valueKind: "number"
        }
      },
      payloads: [
        [
          utilityCard,
          {
            "card-surface_title_a": "Small Helper",
            "card-surface_title_a_url": "https://example.org/projects/small-helper",
            "card-surface_gap-x-3_font-medium": "3,850"
          }
        ]
      ],
      kb
    });
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([
      {
        title: "Render Boost Pack",
        downloads: "266.7K",
        url: "https://example.org/projects/render-boost"
      }
    ]);
  });
});

describe("multi-list same-page extraction and next_batch suppression", () => {
  it("reads the second main list on the same page under batchLimit: 1 instead of refuting after a 5-row sidebar", () => {
    const env = createNeutralEnv();
    const kb = buildKb(env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "docs_reference" },
      nodes: [
        // Intentional grid role + higher rowCount/label match so sidebar is read FIRST.
        { ref: "aaa-sidebar", attributes: { role: "grid", label: "Title Synopsis TOC", rowCount: 25 }, actions: ["read_list"] },
        { ref: "bbb-main", attributes: { role: "list", label: "Main Entries", rowCount: 10 }, actions: ["read_list"] },
        { ref: "next-btn", attributes: { role: "control", label: "Next" }, actions: ["activate"] }
      ]
    };

    const sidebarRows = Array.from({ length: 5 }, (_, idx) => ({
      title: `Sidebar Item ${String(idx + 1)}`,
      url: `https://example.org/nav/${String(idx + 1)}`
    }));
    const mainRows = Array.from({ length: 6 }, (_, idx) => ({
      title: `Option ${String(idx + 1)}`,
      synopsis: `Detailed option description number ${String(idx + 1)} explaining behavior cleanly.`
    }));

    const dispatched: string[] = [];
    const goal: GoalSpec = {
      id: "docs-single-page",
      kind: "extract_data",
      fields: ["title", "synopsis"],
      extraction: { batchLimit: 1 }
    };

    const result = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 8,
      world: {
        currentView: () => view,
        perform: (action, params) => {
          const target = String(params.target ?? "");
          dispatched.push(`${action}:${target}`);
          if (target === "aaa-sidebar") {
            return { ok: true, view, data: { rows: sidebarRows, coverage: { more: true } } };
          }
          if (target === "bbb-main") {
            return { ok: true, view, data: { rows: mainRows, coverage: { more: true } } };
          }
          return { ok: true, view };
        }
      }
    });

    expect(dispatched).toEqual(["read_list:aaa-sidebar", "read_list:bbb-main"]);
    expect(result.status).toBe("achieved");
    expect(result.finalDecision.goalEvaluation.truth).toBe("true");
    // Ensure sidebar batch with 0% synopsis coverage did not dilute coverage or pollute rows.
    const shaped = extractAndShapeRecords({ goal, payloads: result.dataReturned, kb });
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toHaveLength(6);
    expect(shaped.rows[0]?.title).toBe("Option 1");
  });

  it("caps same-page unread list exploration at MAX_SAME_VIEW_LIST_READS and refutes cleanly", () => {
    const env = createNeutralEnv();
    const kb = buildKb(env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "many_lists" },
      nodes: Array.from({ length: 8 }, (_, idx) => ({
        ref: `list-${String(idx + 1)}`,
        attributes: { role: "list", label: `Section ${String(idx + 1)}`, rowCount: 4 },
        actions: ["read_list"]
      }))
    };

    const dispatched: string[] = [];
    const goal: GoalSpec = {
      id: "missing-col-many-lists",
      kind: "extract_data",
      fields: ["title", "author"],
      extraction: { batchLimit: 1 }
    };

    const result = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 12,
      world: {
        currentView: () => view,
        perform: (action, params) => {
          const target = String(params.target ?? "");
          dispatched.push(`${action}:${target}`);
          return {
            ok: true,
            view,
            data: { rows: [{ title: `Only title from ${target}` }], coverage: { more: false } }
          };
        }
      }
    });

    expect(MAX_SAME_VIEW_LIST_READS).toBe(6);
    expect(dispatched).toHaveLength(6);
    expect(result.status).toBe("refuted");
    expect(result.finalDecision.goalEvaluation.truth).toBe("false");

    // Unit-level check on evaluateGoalSatisfaction with unread list flags.
    const wm = ingestEnvironmentView({ environment: env, view, lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 1_000 });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const stillOpen = evaluateGoalSatisfaction(
      goal,
      inf,
      wm,
      [{ rows: [{ title: "Sidebar Only" }], coverage: { more: true } }],
      { batchesRead: 1, distinctPagesRead: 1, sameViewListsRead: 1, hasUnreadListOnCurrentView: true }
    );
    expect(stillOpen.truth).toBe("unknown");
    const capped = evaluateGoalSatisfaction(
      goal,
      inf,
      wm,
      [{ rows: [{ title: "Sidebar Only" }], coverage: { more: true } }],
      { batchesRead: 6, distinctPagesRead: 1, sameViewListsRead: 6, hasUnreadListOnCurrentView: true }
    );
    expect(capped.truth).toBe("false");
  });

  it("handles stateSignature drift after read_list as the same page and suppresses next_batch under batchLimit: 1 and satisfied for_each.source", () => {
    const env = createNeutralEnv();
    const kb = buildKb(env);
    const makeView = (marker: string): EnvironmentView => ({
      settled: true,
      context: { screen: `page_1_${marker}` },
      nodes: [
        { ref: "list-sidebar", attributes: { role: "grid", label: "Title Author", rowCount: 15 }, actions: ["read_list"] },
        { ref: "list-main", attributes: { role: "list", label: "Main", rowCount: 8 }, actions: ["read_list"] },
        { ref: "next-btn", attributes: { role: "control", label: "More" }, actions: ["activate"] }
      ]
    });
    let currentView = makeView("a");
    const dispatched: string[] = [];
    const goal: GoalSpec = {
      id: "drift-single-page",
      kind: "extract_data",
      fields: ["title", "author"],
      extraction: { batchLimit: 1 }
    };

    const driftResult = runSymbolicBenchmarkLoop({
      environment: env,
      kb,
      goal,
      maxCycleSafeSteps: 6,
      world: {
        currentView: () => currentView,
        perform: (action, params) => {
          const target = String(params.target ?? "");
          dispatched.push(`${action}:${target}`);
          if (target === "list-sidebar") {
            currentView = makeView("b"); // minor signature drift, no nav action
            return { ok: true, view: currentView, data: { rows: [{ title: "Nav" }], coverage: { more: true } } };
          }
          if (target === "list-main") {
            return { ok: true, view: currentView, data: { rows: [{ title: "Story", author: "Ada" }], coverage: { more: true } } };
          }
          return { ok: true, view: currentView };
        }
      }
    });
    expect(dispatched).toEqual(["read_list:list-sidebar", "read_list:list-main"]);
    expect(driftResult.status).toBe("achieved");

    // Verify next_batch is suppressed explicitly when batchLimit === 1 (even before reading page 1).
    const viewWithNext: EnvironmentView = {
      settled: true,
      context: { screen: "only_next" },
      nodes: [{ ref: "next-btn", attributes: { role: "control", label: "More" }, actions: ["activate"] }]
    };
    const wm = ingestEnvironmentView({
      environment: env,
      view: viewWithNext,
      lexicon: kb.lexicon,
      groundText: (g) =>
        groundAttributeText({
          nodeId: g.nodeId,
          attribute: g.attribute,
          text: g.text,
          lexicon: g.lexicon ?? kb.lexicon,
          stepIndex: g.stepIndex,
          observedAtMs: g.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 2_000
    });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const suppressedSinglePage = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: wm,
      inferenceState: inf,
      goal: { id: "single-page-only", kind: "extract_data", fields: ["title"], extraction: { batchLimit: 1 } },
      nowMs: 2_000
    });
    expect(suppressedSinglePage.status).toBe("knowledge_gap");
    expect(
      suppressedSinglePage.proofTree.runnerUps.some(
        (r) => r.ruleId === "l2.next-batch" && r.reason === "precondition_false" && (r.detail ?? "").includes("batchLimit (1)")
      )
    ).toBe(true);

    // Verify next_batch is suppressed when for_each.source already collected >= limit source items.
    const forEachGoal: GoalSpec = {
      id: "fe-suppress-next",
      kind: "for_each",
      limit: 2,
      source: {
        id: "fe-src",
        kind: "extract_data",
        fields: ["title"],
        extraction: { batchLimit: 5 }
      },
      itemGoal: {
        id: "fe-item",
        kind: "extract_data",
        fields: ["detail"]
      }
    };
    const suppressedForEach = decideNextSymbolicStep({
      kb,
      environment: env,
      workingMemory: wm,
      inferenceState: inf,
      goal: forEachGoal,
      dataReturned: [{ rows: [{ title: "Item 1" }, { title: "Item 2" }], coverage: { more: true } }],
      nowMs: 2_000
    });
    expect(suppressedForEach.forEachAction).toBe("open_next_item");
    expect(suppressedForEach.action?.action).not.toBe("activate");
    expect(
      getNextBatchSuppressionReason({
        activeGoal: forEachGoal.source,
        forEachTarget: forEachGoal,
        sourcePayloads: [{ rows: [{ title: "Item 1" }, { title: "Item 2" }], coverage: { more: true } }],
        inferenceState: inf,
        workingMemory: wm,
        distinctPagesRead: 1,
        inputBindings: {}
      })
    ).toContain("for_each.source already collected at least 2");
  });
});
