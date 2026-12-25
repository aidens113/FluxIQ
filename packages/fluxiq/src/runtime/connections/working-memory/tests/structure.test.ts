import { describe, expect, it } from "vitest";
import { symbolicObservationSchema } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { ingestEnvironmentView } from "../index.ts";
import type { WorkingMemoryState } from "../types.ts";

function buildStructuralEnvironment() {
  return defineEnvironment({
    id: "structural-board",
    title: "Structural Board",
    runtime: "structural-board",
    attributes: {
      role: { weight: 3, showToModel: false },
      label: { weight: 4 },
      text: { weight: 2 },
      rowIndex: { showToModel: false },
      colIndex: { showToModel: false },
      rowspan: { showToModel: false },
      colspan: { showToModel: false },
      header: { showToModel: false },
      secret_meta: { state: true },
      hidden_reasoner: { showToModel: true, exposeToReasoner: false }
    },
    identity: {
      idFrom: ["role", "label"]
    },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() })
      }
    },
    guidance: {
      instructions: "Operate controls and inspect structured grids and repeating records."
    }
  });
}

function nodeIdByRef(state: WorkingMemoryState, ref: string): string {
  for (const nodeId of state.nodes.keys()) {
    if (state.resolveRef(nodeId) === ref) return nodeId;
  }
  throw new Error(`Missing nodeId for client ref "${ref}".`);
}

function tupleArgs(obs: { readonly args: readonly ({ readonly kind: "literal"; readonly value: unknown } | { readonly kind: "nodeId"; readonly nodeId: string } | { readonly kind: "variable"; readonly name: string })[] }): string[] {
  return obs.args.map((arg) => {
    if (arg.kind === "nodeId") return arg.nodeId;
    if (arg.kind === "literal") return String(arg.value);
    return `$${arg.name}`;
  });
}

function assertAllObservationsValid(state: WorkingMemoryState): void {
  for (const obs of state.observations) {
    expect(() => symbolicObservationSchema.parse(obs)).not.toThrow();
  }
}

describe("working-memory structural extraction (order, repeating groups, grids)", () => {
  it("groups paired 3-row title+meta+spacer grid records (W=3) and isolates leading header row", () => {
    const environment = buildStructuralEnvironment();
    const recordCount = 12;
    const rows: EnvironmentNode[] = [
      {
        ref: "hdr-row",
        attributes: { role: "row" },
        children: [
          { ref: "hdr-rank", attributes: { role: "columnheader", label: "Rank" } },
          { ref: "hdr-item", attributes: { role: "columnheader", label: "Story" } }
        ]
      }
    ];

    for (let i = 0; i < recordCount; i += 1) {
      rows.push(
        {
          ref: `title-row-${i}`,
          attributes: { role: "row" },
          children: [
            { ref: `rank-cell-${i}`, attributes: { role: "cell", text: `${i + 1}.` } },
            {
              ref: `vote-cell-${i}`,
              attributes: { role: "cell" },
              actions: ["activate"]
            },
            {
              ref: `title-cell-${i}`,
              attributes: { role: "cell" },
              children: [
                {
                  ref: `title-text-${i}`,
                  attributes: { role: "heading", label: `Launch Item ${i}` },
                  actions: ["activate"]
                }
              ]
            }
          ]
        },
        {
          ref: `meta-row-${i}`,
          attributes: { role: "row" },
          children: [
            { ref: `indent-cell-${i}`, attributes: { role: "cell" } },
            {
              ref: `meta-cell-${i}`,
              attributes: { role: "cell", colspan: 2 },
              children: [
                {
                  ref: `score-badge-${i}`,
                  attributes: { role: "metric", text: `${20 + i} points` }
                },
                {
                  ref: `comments-badge-${i}`,
                  attributes: { role: "metric", text: `${5 + i} comments` }
                }
              ]
            }
          ]
        },
        {
          ref: `spacer-row-${i}`,
          attributes: { role: "row" },
          children: []
        }
      );
    }

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "feed-grid",
          attributes: { role: "grid", label: "Feed" },
          children: rows
        }
      ]
    };

    const state = ingestEnvironmentView({ environment, view });
    assertAllObservationsValid(state);

    const gridId = nodeIdByRef(state, "feed-grid");
    const headerRowId = nodeIdByRef(state, "hdr-row");
    const repeatingGroups = state.observationsByPredicate.get("repeating_group") ?? [];
    const gridGroups = repeatingGroups.filter((obs) => tupleArgs(obs)[0] === gridId);
    expect(gridGroups).toHaveLength(recordCount);
    const gridGroupIds = new Set(gridGroups.map((obs) => tupleArgs(obs)[1]!));
    for (const obs of gridGroups) {
      expect(tupleArgs(obs)[2]).toBe("3");
    }

    const recordMembers = state.observationsByPredicate.get("record_member") ?? [];
    const gridMembers = recordMembers.filter((obs) => gridGroupIds.has(tupleArgs(obs)[0]!));
    expect(gridMembers).toHaveLength(recordCount * 3);

    // Leading header row must not be included in any repeating data group.
    expect(recordMembers.some((obs) => tupleArgs(obs)[1] === headerRowId)).toBe(false);

    // Title, score, and comments inside record 4 resolve to the exact same outer groupId
    // (even though score and comments are sibling metrics inside meta-cell-4),
    // while record 5 resolves to a distinct groupId.
    const title4 = nodeIdByRef(state, "title-text-4");
    const score4 = nodeIdByRef(state, "score-badge-4");
    const comments4 = nodeIdByRef(state, "comments-badge-4");
    const titleRow4 = nodeIdByRef(state, "title-row-4");
    const metaRow4 = nodeIdByRef(state, "meta-row-4");
    const spacerRow4 = nodeIdByRef(state, "spacer-row-4");
    const score5 = nodeIdByRef(state, "score-badge-5");

    // Cells directly inside a grid row must not produce fake repeating-record groups.
    expect(repeatingGroups.some((obs) => tupleArgs(obs)[0] === titleRow4)).toBe(false);

    const ownerByNode = new Map<string, string[]>();
    for (const obs of state.observationsByPredicate.get("record_owner") ?? []) {
      const [nodeId, groupId] = tupleArgs(obs);
      const list = ownerByNode.get(nodeId!) ?? [];
      list.push(groupId!);
      ownerByNode.set(nodeId!, list);
    }

    const group4 = `grp_${titleRow4}`;
    const group5 = `grp_${nodeIdByRef(state, "title-row-5")}`;
    expect(ownerByNode.get(titleRow4)).toContain(group4);
    expect(ownerByNode.get(metaRow4)).toContain(group4);
    expect(ownerByNode.get(spacerRow4)).toContain(group4);
    expect(ownerByNode.get(title4)).toContain(group4);
    expect(ownerByNode.get(score4)).toContain(group4);
    expect(ownerByNode.get(comments4)).toContain(group4);
    expect(ownerByNode.get(score5)).toContain(group5);
    expect(ownerByNode.get(score5)).not.toContain(group4);
    expect(group4).not.toBe(group5);

    // Check offsets 0, 1, 2 for record 4.
    const rec4Members = gridMembers
      .filter((obs) => tupleArgs(obs)[0] === group4)
      .map((obs) => [tupleArgs(obs)[1], tupleArgs(obs)[2]]);
    expect(rec4Members).toEqual([
      [titleRow4, "0"],
      [metaRow4, "1"],
      [spacerRow4, "2"]
    ]);
  });

  it("computes grid occupancy matrix with multi-row colspan/rowspan headers and shifted body cells", () => {
    const environment = buildStructuralEnvironment();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "missions-grid",
          attributes: { role: "grid", label: "Missions" },
          children: [
            {
              ref: "hdr-row-0",
              attributes: { role: "row" },
              children: [
                { ref: "h-mission", attributes: { role: "columnheader", label: "Mission", rowspan: 2 } },
                { ref: "h-crew", attributes: { role: "columnheader", label: "Crew", colspan: 2 } },
                {
                  ref: "h-duration",
                  attributes: { role: "columnheader", rowspan: 2 },
                  children: [{ ref: "h-duration-label", attributes: { role: "text", label: "  Duration   (hrs)  " } }]
                }
              ]
            },
            {
              ref: "hdr-row-1",
              attributes: { role: "row" },
              children: [
                { ref: "h-commander", attributes: { role: "columnheader", label: "Commander" } },
                { ref: "h-pilot", attributes: { role: "columnheader", label: "Pilot" } }
              ]
            },
            {
              ref: "data-row-0",
              attributes: { role: "row" },
              children: [
                { ref: "c-year-group", attributes: { role: "cell", text: "Mission A", rowspan: 2 } },
                { ref: "c-cmd-a", attributes: { role: "cell", text: "Alpha" } },
                { ref: "c-plt-a", attributes: { role: "cell", text: "Beta" } },
                { ref: "c-dur-a", attributes: { role: "cell", text: "195h" } }
              ]
            },
            {
              ref: "data-row-1",
              attributes: { role: "row" },
              children: [
                // Column 0 is occupied by c-year-group (rowspan=2), so cells shift right to cols 1, 2, 3.
                { ref: "c-cmd-b", attributes: { role: "cell", text: "Gamma" } },
                { ref: "c-pair-b", attributes: { role: "cell", text: "Delta / Epsilon", colspan: 2 } }
              ]
            },
            {
              ref: "data-row-2",
              attributes: { role: "row" },
              children: [
                { ref: "c-explicit", attributes: { role: "cell", text: "Explicit", colIndex: 3, header: "  Custom   Col  " } }
              ]
            }
          ]
        }
      ]
    };

    const state = ingestEnvironmentView({ environment, view });
    assertAllObservationsValid(state);

    const gridId = nodeIdByRef(state, "missions-grid");
    const hMission = nodeIdByRef(state, "h-mission");
    const hCrew = nodeIdByRef(state, "h-crew");
    const hDuration = nodeIdByRef(state, "h-duration");
    const hCommander = nodeIdByRef(state, "h-commander");
    const hPilot = nodeIdByRef(state, "h-pilot");

    const gridHeaders = (state.observationsByPredicate.get("grid_header_cell") ?? []).map(tupleArgs);
    expect(gridHeaders).toEqual(
      expect.arrayContaining([
        [gridId, "0", hMission],
        [gridId, "1", hCrew],
        [gridId, "2", hCrew],
        [gridId, "3", hDuration],
        [gridId, "1", hCommander],
        [gridId, "2", hPilot]
      ])
    );
    expect(gridHeaders).toHaveLength(6);

    const row2 = nodeIdByRef(state, "data-row-0");
    const row3 = nodeIdByRef(state, "data-row-1");
    const row4 = nodeIdByRef(state, "data-row-2");
    const cYear = nodeIdByRef(state, "c-year-group");
    const cCmdB = nodeIdByRef(state, "c-cmd-b");
    const cPairB = nodeIdByRef(state, "c-pair-b");
    const cExplicit = nodeIdByRef(state, "c-explicit");

    const gridCells = (state.observationsByPredicate.get("grid_cell") ?? []).map(tupleArgs);
    expect(gridCells).toEqual(
      expect.arrayContaining([
        [row2, "0", cYear],
        [row3, "0", cYear],
        [row3, "1", cCmdB],
        [row3, "2", cPairB],
        [row3, "3", cPairB],
        [row4, "3", cExplicit]
      ])
    );

    const rowIndices = new Map(
      (state.observationsByPredicate.get("grid_row_index") ?? []).map((obs) => {
        const [id, idx] = tupleArgs(obs);
        return [id!, idx!];
      })
    );
    expect(rowIndices.get(row2)).toBe("2");
    expect(rowIndices.get(row3)).toBe("3");
    expect(rowIndices.get(cYear)).toBe("2");
    expect(rowIndices.get(cCmdB)).toBe("3");

    const colIndices = (state.observationsByPredicate.get("grid_col_index") ?? []).map(tupleArgs);
    expect(colIndices).toEqual(
      expect.arrayContaining([
        [cYear, "0"],
        [cCmdB, "1"],
        [cPairB, "2"],
        [cPairB, "3"],
        [cExplicit, "3"]
      ])
    );

    const headersByCell = new Map<string, string[]>();
    for (const obs of state.observationsByPredicate.get("cell_header") ?? []) {
      const [cellId, headerText] = tupleArgs(obs);
      const list = headersByCell.get(cellId!) ?? [];
      list.push(headerText!);
      headersByCell.set(cellId!, list);
    }

    expect(headersByCell.get(cYear)).toEqual(["mission"]);
    expect(headersByCell.get(cCmdB)).toEqual(["crew", "commander"]);
    expect(headersByCell.get(cPairB)).toEqual(["crew", "pilot", "duration (hrs)"]);
    expect(headersByCell.get(cExplicit)).toEqual(["custom col", "duration (hrs)"]);

    // Verify showToModel: false structural attributes stay exposed to reasoner while
    // exposeToReasoner: false and secret attributes are withheld.
    const serialized = JSON.stringify(state.observations);
    expect(serialized).not.toContain("hidden_reasoner");
    expect(serialized).not.toContain("secret_meta");
  });

  it("propagates record_owner directly from 5-level nested card subtrees to their owning groupId", () => {
    const environment = buildStructuralEnvironment();
    const cards: EnvironmentNode[] = Array.from({ length: 4 }, (_, i) => ({
      ref: `card-${i}`,
      attributes: { role: "card", label: `Repo ${i}` },
      children: [
        {
          ref: `body-${i}`,
          attributes: { role: "panel" },
          children: [
            {
              ref: `stats-${i}`,
              attributes: { role: "region" },
              children: [
                {
                  ref: `metric-wrap-${i}`,
                  attributes: { role: "group" },
                  children: [
                    {
                      ref: `stars-leaf-${i}`,
                      attributes: { role: "metric", text: `${1000 + i} stars` }
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }));

    const state = ingestEnvironmentView({
      environment,
      view: {
        settled: true,
        nodes: [
          {
            ref: "card-list",
            attributes: { role: "list", label: "Results" },
            children: cards
          }
        ]
      }
    });
    assertAllObservationsValid(state);

    const listId = nodeIdByRef(state, "card-list");
    const groups = state.observationsByPredicate.get("repeating_group") ?? [];
    expect(groups).toHaveLength(4);
    for (const obs of groups) {
      expect(tupleArgs(obs)[0]).toBe(listId);
      expect(tupleArgs(obs)[2]).toBe("1");
    }

    const ownerByNode = new Map<string, string[]>();
    for (const obs of state.observationsByPredicate.get("record_owner") ?? []) {
      const [nodeId, groupId] = tupleArgs(obs);
      const list = ownerByNode.get(nodeId!) ?? [];
      list.push(groupId!);
      ownerByNode.set(nodeId!, list);
    }

    for (let i = 0; i < 4; i += 1) {
      const cardId = nodeIdByRef(state, `card-${i}`);
      const expectedGroup = `grp_${cardId}`;
      expect(ownerByNode.get(cardId)).toEqual([expectedGroup]);
      expect(ownerByNode.get(nodeIdByRef(state, `body-${i}`))).toEqual([expectedGroup]);
      expect(ownerByNode.get(nodeIdByRef(state, `stats-${i}`))).toEqual([expectedGroup]);
      expect(ownerByNode.get(nodeIdByRef(state, `metric-wrap-${i}`))).toEqual([expectedGroup]);
      expect(ownerByNode.get(nodeIdByRef(state, `stars-leaf-${i}`))).toEqual([expectedGroup]);
    }
  });

  it("emits O(k) observations for a 200-item list with zero all-pairs sibling_of blow-up", () => {
    const environment = buildStructuralEnvironment();
    const count = 200;
    const items: EnvironmentNode[] = Array.from({ length: count }, (_, i) => ({
      ref: `item-${i}`,
      attributes: {
        role: "card",
        label: `Listing ${i}`,
        secret_meta: `secret-${i}`,
        hidden_reasoner: "do-not-expose"
      },
      secret: ["secret_meta"],
      actions: ["activate"]
    }));

    const state = ingestEnvironmentView({
      environment,
      view: {
        settled: true,
        nodes: [
          {
            ref: "catalog-list",
            attributes: { role: "list", label: "Listings" },
            children: items
          }
        ]
      }
    });

    expect(state.observationsByPredicate.get("sibling_of") ?? []).toHaveLength(0);
    expect(state.observationsByPredicate.get("child_index") ?? []).toHaveLength(count + 1);
    expect(state.observationsByPredicate.get("next_sibling") ?? []).toHaveLength(count - 1);
    expect(state.observationsByPredicate.get("repeating_group") ?? []).toHaveLength(count);
    expect(state.observationsByPredicate.get("record_member") ?? []).toHaveLength(count);
    expect(state.observationsByPredicate.get("record_owner") ?? []).toHaveLength(count);

    // Strictly linear in k (far below the old 39,800 quadratic sibling_of facts).
    expect(state.observations.length).toBeLessThan(3_000);

    // Check first and last ordering links.
    const firstId = nodeIdByRef(state, "item-0");
    const secondId = nodeIdByRef(state, "item-1");
    const lastId = nodeIdByRef(state, `item-${count - 1}`);
    const nextSiblings = (state.observationsByPredicate.get("next_sibling") ?? []).map(tupleArgs);
    expect(nextSiblings[0]).toEqual([firstId, secondId]);
    expect(nextSiblings[nextSiblings.length - 1]).toEqual([nodeIdByRef(state, `item-${count - 2}`), lastId]);

    // No secret or exposeToReasoner: false values leaked anywhere.
    const serialized = JSON.stringify(state.observations);
    expect(serialized).not.toContain("secret-0");
    expect(serialized).not.toContain("do-not-expose");
    expect(serialized).not.toContain("item-0");
  });
});
