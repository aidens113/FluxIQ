import { computeKnowledgePackDigest, type KnowledgePack } from "@fluxiq/contracts/connections";
import { defineEnvironment, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  extractAndShapeRecords,
  extractRecordsFromWorkingMemory,
  evaluateGoalFilterExpr,
  resolveRecordFieldValue,
  shapeSymbolicRunOutputs,
  buildFieldAliasIndex
} from "../index.ts";

const NEUTRAL_ENV = defineEnvironment({
  id: "test-neutral-extract",
  title: "Neutral Extraction Test Env",
  runtime: "neutral",
  attributes: {
    role: { weight: 3, compare: "exact", showToModel: false },
    text: { weight: 3, compare: "text" },
    label: { weight: 3, compare: "text" },
    title: { weight: 3, compare: "text" },
    summary: { weight: 2, compare: "text" },
    author: { weight: 2, compare: "text" },
    resource_ref: { weight: 2, compare: "exact" },
    rowIndex: { weight: 1, compare: "exact", showToModel: false },
    colIndex: { weight: 1, compare: "exact", showToModel: false },
    rowspan: { weight: 1, compare: "exact", showToModel: false },
    colspan: { weight: 1, compare: "exact", showToModel: false }
  },
  identity: { idFrom: ["role", "text", "label", "title"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    activate: { description: "Activate control.", params: z.object({}), returns: "view" }
  },
  guidance: { instructions: "Read neutral structured records." },
  words: { view: "screen", node: "item" }
});

function buildState(view: EnvironmentView, extraAlias?: readonly [string, string][]) {
  const packs: KnowledgePack[] = [FLUXIQ_GLOBAL_MODEL_V0];
  if (extraAlias !== undefined && extraAlias.length > 0) {
    const payload = {
      schemaVersion: "1.0.0" as const,
      id: "test.ws5.aliases",
      version: "0.1.0",
      name: "WS5 Alias Overrides",
      layer: "l2_environment" as const,
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: extraAlias.map(([canonical, alias], idx) => ({
        id: `l2.alias.${idx}`,
        predicate: "field_alias",
        args: [
          { kind: "literal" as const, value: canonical },
          { kind: "literal" as const, value: alias }
        ],
        layer: "l2_environment" as const,
        evidenceGrade: "validated" as const
      })),
      lexicon: [],
      rules: []
    };
    packs.push({ ...payload, digest: computeKnowledgePackDigest(payload) });
  }
  const kb = compileKnowledgeBase(packs, NEUTRAL_ENV);
  const workingMemory = ingestEnvironmentView({
    environment: NEUTRAL_ENV,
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
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { kb, workingMemory, inferenceState };
}

describe("planner/extraction-engine", () => {
  it("resolves columns via L1/L2 field_alias facts and camelCase/snake_case/parenthetical normalization", () => {
    const { kb, inferenceState } = buildState({ settled: true, nodes: [] }, [["score", "karma_pts"]]);
    const aliasIndex = buildFieldAliasIndex(inferenceState);
    expect(kb.factsByPredicate.get("field_alias")?.length).toBeGreaterThan(10);

    const record = {
      heading: "Deterministic Agents",
      by: "ada",
      upvotes: "56 points",
      published_at: "March 15, 2026",
      "Duration (hrs)": "3d 4h 22m"
    };

    expect(resolveRecordFieldValue(record, "title", aliasIndex).value).toBe("Deterministic Agents");
    expect(resolveRecordFieldValue(record, "author", aliasIndex).value).toBe("ada");
    expect(resolveRecordFieldValue(record, "points", aliasIndex).value).toBe("56 points");
    expect(resolveRecordFieldValue(record, "submittedDate", aliasIndex).value).toBe("March 15, 2026");
    expect(resolveRecordFieldValue(record, "duration", aliasIndex).value).toBe("3d 4h 22m");
    expect(resolveRecordFieldValue(record, "score", aliasIndex).value).toBe("56 points");
    expect(resolveRecordFieldValue({ karma_pts: 88 }, "points", aliasIndex).value).toBe(88);
  });

  it("evaluates compound GoalFilterExpr (and/or/not, targetFields, formatted metrics, durations, and dates)", () => {
    const { inferenceState } = buildState({ settled: true, nodes: [] });
    const aliasIndex = buildFieldAliasIndex(inferenceState);
    const options = {
      aliasIndex,
      inputBindings: { minStars: 1000 },
      isSubtypeOf: inferenceState.kb.isSubtypeOf
    };

    const row = {
      title: "Symbolic Planning Core",
      abstract: "Automated environment synthesis without fragile scripts.",
      score: "56 points",
      stats: "56 points, 234 comments",
      stars: "12.4k",
      price: "$18.50",
      duration: "127 hours 18 minutes",
      submittedDate: "2026-03-15",
      age: "3 hours ago",
      status: "published",
      tags: ["core", "symbolic"]
    };

    expect(
      evaluateGoalFilterExpr(
        {
          kind: "and",
          exprs: [
            {
              kind: "or",
              exprs: [
                {
                  kind: "predicate",
                  field: "title",
                  targetFields: ["title", "abstract"],
                  operator: "contains",
                  value: { kind: "literal", value: "synthesis" }
                },
                {
                  kind: "predicate",
                  field: "title",
                  operator: "contains",
                  value: { kind: "literal", value: "unrelated" }
                }
              ]
            },
            {
              kind: "not",
              expr: {
                kind: "predicate",
                field: "status",
                operator: "eq",
                value: { kind: "literal", value: "archived" }
              }
            },
            { kind: "predicate", field: "points", operator: "gte", value: { kind: "literal", value: 20 } },
            {
              kind: "predicate",
              field: "stats",
              operator: "gte",
              unit: "comment",
              valueKind: "number",
              value: { kind: "literal", value: 200 }
            },
            { kind: "predicate", field: "stars", operator: "gte", value: { kind: "variable", name: "minStars" } },
            { kind: "predicate", field: "price", operator: "lt", value: { kind: "literal", value: 20 } },
            {
              kind: "predicate",
              field: "duration",
              operator: "gt",
              valueKind: "duration",
              value: { kind: "literal", value: "3d 4h 22m" }
            },
            {
              kind: "predicate",
              field: "submittedDate",
              operator: "gt",
              valueKind: "date",
              value: { kind: "literal", value: "March 10, 2026" }
            },
            {
              kind: "predicate",
              field: "age",
              operator: "gt",
              valueKind: "date",
              value: { kind: "literal", value: "2d ago" }
            }
          ]
        },
        row,
        options
      )
    ).toBe(true);

    expect(
      evaluateGoalFilterExpr(
        {
          kind: "predicate",
          field: "title",
          targetFields: ["title", "abstract"],
          operator: "neq",
          value: { kind: "literal", value: "Symbolic Planning Core" }
        },
        row,
        options
      )
    ).toBe(false);
  });

  it("deduplicates across batches preserving order, remaps EnvironmentReadData columns, filters, sorts, slices, and projects", () => {
    const { kb, inferenceState } = buildState({ settled: true, nodes: [] });
    const shaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title", "author", "points", "comments", "submittedDate"],
        filter: {
          kind: "and",
          exprs: [
            { kind: "predicate", field: "points", operator: "gte", value: { kind: "literal", value: 20 } },
            {
              kind: "or",
              exprs: [
                { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "agent" } },
                { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "symbolic" } }
              ]
            }
          ]
        },
        extraction: {
          batchLimit: 2,
          rowLimit: 2,
          dedupeBy: ["title", "author"],
          preserveOrder: true,
          optionalFields: ["comments"],
          sort: { field: "submittedDate", direction: "desc" }
        }
      },
      payloads: [
        {
          columns: [
            { id: "c1", key: "heading" },
            { id: "c2", key: "by" },
            { id: "c3", key: "score" }
          ],
          rows: [
            { c1: "Symbolic Engine", c2: "alice", c3: "45 points", comments: "12 comments", published_at: "2026-03-10" },
            { c1: "Low Score Agent", c2: "bob", c3: "5 points", comments: "2 comments", published_at: "2026-03-12" },
            { c1: "Agent Runtime", c2: "carol", c3: "12.4k", published_at: "2026-03-15" }
          ],
          coverage: { more: true }
        },
        [
          { title: "  symbolic engine ", author: "ALICE", points: 46, comments: "13 comments", submitted_date: "2026-03-10" },
          { title: "Agent Planner", author: "dave", points: 80, comments: 9, submitted_date: "2026-03-14" }
        ]
      ],
      inferenceState,
      kb
    });

    expect(shaped.batchesObserved).toBe(2);
    expect(shaped.rawRecordCount).toBe(5);
    expect(shaped.dedupedRemoved).toBe(1);
    expect(shaped.dedupedRecordCount).toBe(4);
    expect(shaped.filteredRows).toHaveLength(3);
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([
      { title: "Agent Runtime", author: "carol", points: "12.4k", comments: null, submittedDate: "2026-03-15" },
      { title: "Agent Planner", author: "dave", points: 80, comments: 9, submittedDate: "2026-03-14" }
    ]);

    const output = shapeSymbolicRunOutputs(
      [
        {
          rows: [
            { heading: "Symbolic Engine", by: "alice", score: 45, published_at: "2026-03-10" },
            { heading: "Symbolic Engine", by: "alice", score: 46, published_at: "2026-03-10" }
          ]
        }
      ],
      {
        goal: {
          kind: "sequence",
          steps: [
            { kind: "achieve_facts", facts: [{ atom: { predicate: "ready", args: [{ kind: "literal", value: true }] } }] },
            {
              kind: "extract_data",
              fields: ["title", "author", "points"],
              extraction: { dedupeBy: ["title", "author"] }
            }
          ]
        },
        kb
      }
    );
    expect(output).toEqual({
      columns: ["title", "author", "points"],
      rows: [{ title: "Symbolic Engine", author: "alice", points: 45 }],
      totalRows: 1,
      rawRecordCount: 2,
      dedupedRemoved: 1,
      batchesRead: 1
    });
  });

  it("synthesizes records from merged-header grids and paired repeating groups in working memory", () => {
    const gridView: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "nav-grid",
          attributes: { role: "grid", title: "Related Links" },
          children: [
            {
              ref: "nav-hdr",
              attributes: { role: "header_row", rowIndex: 0 },
              children: [{ ref: "nh-0", attributes: { role: "columnheader", text: "Topic" } }]
            },
            {
              ref: "nav-r1",
              attributes: { role: "row", rowIndex: 1 },
              children: [{ ref: "nc-0", attributes: { role: "cell", text: "Ignored navbox" } }]
            }
          ]
        },
        {
          ref: "mission-grid",
          attributes: { role: "grid", title: "Missions Log" },
          children: [
            {
              ref: "m-hdr-0",
              attributes: { role: "header_row", rowIndex: 0 },
              children: [
                { ref: "mh-mission", attributes: { role: "columnheader", text: "Mission", rowspan: 2 } },
                { ref: "mh-crew", attributes: { role: "columnheader", text: "Crew", colspan: 2 } },
                { ref: "mh-dur", attributes: { role: "columnheader", text: "Duration", rowspan: 2 } }
              ]
            },
            {
              ref: "m-hdr-1",
              attributes: { role: "header_row", rowIndex: 1 },
              children: [
                { ref: "mh-cmd", attributes: { role: "columnheader", text: "Commander" } },
                { ref: "mh-pilot", attributes: { role: "columnheader", text: "Pilot" } }
              ]
            },
            {
              ref: "m-r1",
              attributes: { role: "row", rowIndex: 2 },
              children: [
                { ref: "mc-0", attributes: { role: "cell", text: "Mission Alpha", resource_ref: "res://alpha" } },
                { ref: "mc-1", attributes: { role: "cell", text: "Cmdr One" } },
                { ref: "mc-2", attributes: { role: "cell", text: "Pilot One" } },
                { ref: "mc-3", attributes: { role: "cell", text: "127 hours 18 minutes" } }
              ]
            },
            {
              ref: "m-r2",
              attributes: { role: "row", rowIndex: 3 },
              children: [
                { ref: "mc-10", attributes: { role: "cell", text: "Mission Beta" } },
                { ref: "mc-11", attributes: { role: "cell", text: "Cmdr Two" } },
                { ref: "mc-12", attributes: { role: "cell", text: "Pilot Two" } },
                { ref: "mc-13", attributes: { role: "cell", text: "3d 4h 22m" } }
              ]
            }
          ]
        }
      ]
    };

    const gridState = buildState(gridView);
    const gridRecords = extractRecordsFromWorkingMemory(gridState.workingMemory, gridState.inferenceState, {
      sourceHint: "missions"
    });
    expect(gridRecords).toHaveLength(2);
    expect(gridRecords[0]?.mission).toBe("Mission Alpha");
    expect(gridRecords[0]?.commander).toBe("Cmdr One");
    expect(gridRecords[0]?.resource_ref).toBe("res://alpha");
    expect(gridRecords[0]?.duration).toBe("127 hours 18 minutes");
    expect(gridRecords[1]?.mission).toBe("Mission Beta");

    const pairedView: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "feed",
          attributes: { role: "grid" },
          children: [
            {
              ref: "t1",
              attributes: { role: "row" },
              children: [{ ref: "t1-label", attributes: { role: "title", text: "First Story", resource_ref: "res://s1" } }]
            },
            {
              ref: "m1",
              attributes: { role: "meta_row" },
              children: [{ ref: "m1-text", attributes: { role: "text", text: "56 points 14 comments 3 hours ago" } }]
            },
            { ref: "sp1", attributes: { role: "spacer" } },
            {
              ref: "t2",
              attributes: { role: "row" },
              children: [{ ref: "t2-label", attributes: { role: "title", text: "Second Story", resource_ref: "res://s2" } }]
            },
            {
              ref: "m2",
              attributes: { role: "meta_row" },
              children: [{ ref: "m2-text", attributes: { role: "text", text: "12 points 2 comments 2d ago" } }]
            },
            { ref: "sp2", attributes: { role: "spacer" } }
          ]
        }
      ]
    };

    const pairedState = buildState(pairedView);
    const pairedShaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title", "points", "comments", "resource_ref"],
        constraints: [{ field: "points", operator: "gte", value: { kind: "literal", value: 20 } }]
      },
      payloads: [],
      workingMemory: pairedState.workingMemory,
      inferenceState: pairedState.inferenceState
    });
    expect(pairedShaped.usedWorkingMemoryFallback).toBe(true);
    expect(pairedShaped.rows).toEqual([
      { title: "First Story", points: 56, comments: 14, resource_ref: "res://s1" }
    ]);

    const enriched = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title", "points", "comments"]
      },
      payloads: [[{ title: "First Story" }]],
      workingMemory: pairedState.workingMemory,
      inferenceState: pairedState.inferenceState
    });
    expect(enriched.usedWorkingMemoryFallback).toBe(true);
    expect(enriched.rows).toEqual([{ title: "First Story", points: 56, comments: 14 }]);
  });

  it("handles missing values cleanly at end of sort and respects minFieldCoverage = 0 and optional synonym fields", () => {
    const { inferenceState } = buildState({ settled: true, nodes: [] });
    const shaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title", "score", "comments"],
        extraction: {
          optionalFields: ["points"],
          minFieldCoverage: 0,
          sort: { field: "score", direction: "desc" }
        }
      },
      payloads: [
        [
          { title: "Missing Score" },
          { title: "Low", score: 10 },
          { title: "High", score: "12.4k" }
        ]
      ],
      inferenceState
    });
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows.map((row) => row.title)).toEqual(["High", "Low", "Missing Score"]);
  });

  it("keeps achieve_facts output shapes unchanged and shapes for_each itemGoal extractions", () => {
    expect(shapeSymbolicRunOutputs([{ ok: true }], { goal: { kind: "achieve_facts", facts: [] } })).toEqual({ ok: true });
    expect(shapeSymbolicRunOutputs([{ a: 1 }, { b: 2 }])).toEqual({ records: [{ a: 1 }, { b: 2 }] });
    expect(
      shapeSymbolicRunOutputs([[{ title: "Detail A" }, { title: "Detail A" }]], {
        goal: {
          kind: "for_each",
          source: { kind: "extract_data", fields: ["title"] },
          itemGoal: { kind: "extract_data", fields: ["title"] }
        }
      })
    ).toEqual({
      columns: ["title"],
      rows: [{ title: "Detail A" }],
      totalRows: 1,
      rawRecordCount: 2,
      dedupedRemoved: 1,
      batchesRead: 1
    });
  });

  it("matches camelCase/snake_case/compact keys, noisy structured raw keys, and guards address suffixes", () => {
    const { inferenceState } = buildState({ settled: true, nodes: [] });
    const aliasIndex = buildFieldAliasIndex(inferenceState);

    // Tier 2: camelCase <-> snake_case and compact identifier matching
    expect(resolveRecordFieldValue({ quest_points: 200 }, "questPoints", aliasIndex).value).toBe(200);
    expect(resolveRecordFieldValue({ questpoints: 175 }, "questPoints", aliasIndex).value).toBe(175);
    expect(resolveRecordFieldValue({ questPoints: 150 }, "quest_points", aliasIndex).value).toBe(150);

    // Tier 3: noisy structured keys + address-suffix guard
    const feedRow = {
      td_3_titleline_a_url: "https://example.org/deterministic-planner",
      td_3_span_titleline_a: "Deterministic Symbolic Planner",
      td_subtext_subline_score: "142 points",
      td_subtext_subline_a_2: "47 comments"
    };
    // Even though `td_3_titleline_a_url` appears first, the `_url` suffix guard prevents matching `title`.
    expect(resolveRecordFieldValue(feedRow, "title", aliasIndex)).toEqual({
      found: true,
      key: "td_3_span_titleline_a",
      value: "Deterministic Symbolic Planner"
    });
    expect(resolveRecordFieldValue(feedRow, "url", aliasIndex)).toEqual({
      found: true,
      key: "td_3_titleline_a_url",
      value: "https://example.org/deterministic-planner"
    });
    expect(resolveRecordFieldValue(feedRow, "link", aliasIndex).value).toBe(
      "https://example.org/deterministic-planner"
    );
    expect(resolveRecordFieldValue(feedRow, "points", aliasIndex)).toEqual({
      found: true,
      key: "td_subtext_subline_score",
      value: "142 points"
    });
    // Tier 4: value-label fallback finds `"47 comments"` on an unlabeled key
    expect(resolveRecordFieldValue(feedRow, "comments", aliasIndex)).toEqual({
      found: true,
      key: "td_subtext_subline_a_2",
      value: "47 comments"
    });

    // Tier 3: package/catalog noisy structured keys (`name`, `version`, `description`, `downloads`)
    const packageRow = {
      "crate-row_header_a_name_svelte": "serde",
      "crate-row_header_span_version": "1.0.210",
      "crate-row_body_description_text": "Generic serialization framework",
      "crate-row_stats_downloads_count": "12.4k downloads",
      row_col_titleline: "Serde Crate",
      row_col_score: "98 points"
    };
    expect(resolveRecordFieldValue(packageRow, "name", aliasIndex).value).toBe("serde");
    expect(resolveRecordFieldValue(packageRow, "version", aliasIndex).value).toBe("1.0.210");
    expect(resolveRecordFieldValue(packageRow, "description", aliasIndex).value).toBe(
      "Generic serialization framework"
    );
    expect(resolveRecordFieldValue(packageRow, "downloads", aliasIndex).value).toBe("12.4k downloads");
    expect(resolveRecordFieldValue(packageRow, "title", aliasIndex).value).toBe("Serde Crate");
    expect(resolveRecordFieldValue(packageRow, "score", aliasIndex).value).toBe("98 points");

    // Address-suffix guard must not match `_href`/`_link`/`_src` when requesting a non-address field
    expect(
      resolveRecordFieldValue(
        { author_href: "https://example.org/users/ada", author_src: "https://example.org/avatar.png" },
        "author",
        aliasIndex
      ).found
    ).toBe(false);

    // Tier 4 address fallback skips action links and picks the non-action https:// address
    const fallbackAddressRow = {
      col_0: "https://example.org/vote?id=99&how=up",
      col_1: "https://example.org/articles/42",
      col_2: "Article Title"
    };
    expect(resolveRecordFieldValue(fallbackAddressRow, "url", aliasIndex)).toEqual({
      found: true,
      key: "col_1",
      value: "https://example.org/articles/42"
    });
  });

  it("extracts and filters numerically over value-label fallback and abbreviated numbers", () => {
    const { kb, inferenceState } = buildState({ settled: true, nodes: [] });
    const shaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["title", "version", "downloads", "comments", "editions"],
        filter: {
          kind: "and",
          exprs: [
            { kind: "predicate", field: "downloads", operator: "gte", value: { kind: "literal", value: 10_000 } },
            { kind: "predicate", field: "comments", operator: "gt", value: { kind: "literal", value: 20 } }
          ]
        },
        extraction: {
          optionalFields: ["editions"],
          sort: { field: "downloads", direction: "desc" }
        }
      },
      payloads: [
        [
          {
            row_col_titleline: "Alpha Package",
            row_col_version: "2.1.0",
            row_col_downloads: "12.4k downloads",
            col_meta_a: "47 comments",
            col_meta_b: "18 editions"
          },
          {
            row_col_titleline: "Beta Package",
            row_col_version: "1.4.0",
            row_col_downloads: "500 downloads",
            col_meta_a: "95 comments"
          },
          {
            row_col_titleline: "Gamma Package",
            row_col_version: "3.0.0",
            col_meta_stats: "1.5M downloads, 32 comments"
          },
          {
            row_col_titleline: "Delta Package",
            row_col_version: "0.9.0",
            row_col_downloads: "12,400+",
            col_meta_a: "5 comments"
          }
        ]
      ],
      inferenceState,
      kb
    });

    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([
      {
        title: "Gamma Package",
        version: "3.0.0",
        downloads: "1.5M downloads",
        comments: "32 comments",
        editions: null
      },
      {
        title: "Alpha Package",
        version: "2.1.0",
        downloads: "12.4k downloads",
        comments: "47 comments",
        editions: "18 editions"
      }
    ]);
  });

  it("evaluates whole-record label matches_concept and not contains filters over messy mission tables", () => {
    const { kb, inferenceState } = buildState({ settled: true, nodes: [] });
    const shaped = extractAndShapeRecords({
      goal: {
        kind: "extract_data",
        fields: ["mission", "date", "crew", "duration"],
        filter: {
          kind: "and",
          exprs: [
            {
              kind: "predicate",
              field: "label",
              operator: "matches_concept",
              value: { kind: "literal", value: "landed on the Moon" },
              valueKind: "text"
            },
            {
              kind: "not",
              expr: {
                kind: "or",
                exprs: [
                  {
                    kind: "predicate",
                    field: "label",
                    operator: "contains",
                    value: { kind: "literal", value: "Earth-orbit" },
                    valueKind: "text"
                  },
                  {
                    kind: "predicate",
                    field: "label",
                    operator: "contains",
                    value: { kind: "literal", value: "lunar-orbit-only" },
                    valueKind: "text"
                  }
                ]
              }
            }
          ]
        }
      },
      payloads: [
        [
          {
            Mission: "Apollo 7",
            Date: "Oct 11-22, 1968",
            Crew: "Schirra, Eisele, Cunningham",
            Summary: "First crewed Apollo flight; Earth-orbit test of CSM. Flight time 10 days."
          },
          {
            Mission: "Apollo 8",
            Date: "Dec 21-27, 1968",
            Crew: "Borman, Lovell, Anders",
            Summary: "First crewed flight to the Moon; ten lunar orbits."
          },
          {
            Mission: "Apollo 10",
            Date: "May 18-26, 1969",
            Crew: "Stafford, Young, Cernan",
            Summary: "Dress rehearsal for lunar landing; lunar-orbit-only mission. Duration 8 days."
          },
          {
            Mission: "Apollo 11",
            Date: "July 16-24, 1969",
            Crew: "Armstrong, Aldrin, Collins",
            Summary: "First landing, in Tranquility Base, Sea of Tranquility. Surface EVA: 2h 31m.",
            reference_url: "https://example.org/compare/earth-orbit"
          },
          {
            Mission: "Apollo 12",
            Date: "Nov 14-24, 1969",
            Crew: "Conrad, Gordon, Bean",
            Summary: "First crewed pinpoint lunar landing, in Ocean of Storms. Surface EVA: 7h 45m."
          },
          {
            Mission: "Apollo 13",
            Date: "Apr 11-17, 1970",
            Crew: "Lovell, Swigert, Haise",
            Summary: "Landing aborted after oxygen tank explosion; looped around the Moon. Flight 5 days."
          },
          {
            Mission: "Apollo 15",
            Date: "Jul 26-Aug 7, 1971",
            Crew: "Scott, Worden, Irwin",
            Summary: "First J-mission with Lunar Roving Vehicle; landed at Hadley-Apennine. Surface EVA: 18h 35m."
          }
        ]
      ],
      inferenceState,
      kb
    });

    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([
      {
        mission: "Apollo 11",
        date: "July 16-24, 1969",
        crew: "Armstrong, Aldrin, Collins",
        duration: "2h 31m"
      },
      {
        mission: "Apollo 12",
        date: "Nov 14-24, 1969",
        crew: "Conrad, Gordon, Bean",
        duration: "7h 45m"
      },
      {
        mission: "Apollo 15",
        date: "Jul 26-Aug 7, 1971",
        crew: "Scott, Worden, Irwin",
        duration: "18h 35m"
      }
    ]);

    // Single-word matches_concept stays strict and uses isSubtypeOf; non-prepositional phrases require all lemmas.
    const filterOpts = {
      aliasIndex: buildFieldAliasIndex(inferenceState),
      isSubtypeOf: (child: string, ancestor: string) => child === "cup" && ancestor === "vessel"
    };
    const singleWordExpr = {
      kind: "predicate" as const,
      field: "label",
      operator: "matches_concept" as const,
      value: { kind: "literal" as const, value: "vessel" }
    };
    expect(evaluateGoalFilterExpr(singleWordExpr, { title: "Ceramic cup" }, filterOpts)).toBe(true);
    expect(evaluateGoalFilterExpr(singleWordExpr, { title: "Wooden chair" }, filterOpts)).toBe(false);

    const nounPhraseExpr = {
      kind: "predicate" as const,
      field: "label",
      operator: "matches_concept" as const,
      value: { kind: "literal" as const, value: "lunar landing" }
    };
    expect(evaluateGoalFilterExpr(nounPhraseExpr, { category: "Lunar", outcome: "First landing" }, filterOpts)).toBe(true);
    expect(evaluateGoalFilterExpr(nounPhraseExpr, { category: "Lunar", outcome: "Ten orbits" }, filterOpts)).toBe(false);
  });
});
