import { describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  extractGoalFocusTerms,
  pruneViewToFocusCone,
  shouldWidenFocusCone
} from "../focus-cone.ts";
import type { FocusConeCompletenessMask } from "../focus-cone.ts";

function countAllNodes(roots: readonly EnvironmentNode[]): number {
  const stack: EnvironmentNode[] = [...roots];
  let total = 0;
  while (stack.length > 0) {
    const node = stack.pop()!;
    total += 1;
    if (node.children !== undefined) {
      for (const child of node.children) {
        stack.push(child);
      }
    }
  }
  return total;
}

function collectRefMap(roots: readonly EnvironmentNode[]): Map<string, { node: EnvironmentNode; parentRef: string | undefined; depth: number }> {
  const map = new Map<string, { node: EnvironmentNode; parentRef: string | undefined; depth: number }>();
  const stack: Array<{ node: EnvironmentNode; parentRef: string | undefined; depth: number }> = roots.map((node) => ({
    node,
    parentRef: undefined,
    depth: 0
  }));
  while (stack.length > 0) {
    const entry = stack.pop()!;
    expect(map.has(entry.node.ref)).toBe(false);
    map.set(entry.node.ref, entry);
    if (entry.node.children !== undefined) {
      for (let i = entry.node.children.length - 1; i >= 0; i -= 1) {
        stack.push({
          node: entry.node.children[i]!,
          parentRef: entry.node.ref,
          depth: entry.depth + 1
        });
      }
    }
  }
  return map;
}

function collectOrderIndices(original: EnvironmentView): Map<string, number> {
  const order = new Map<string, number>();
  let idx = 0;
  const walk = (nodes: readonly EnvironmentNode[]): void => {
    for (const node of nodes) {
      order.set(node.ref, idx);
      idx += 1;
      if (node.children !== undefined) {
        walk(node.children);
      }
    }
  };
  walk(original.nodes);
  return order;
}

function assertTreeIntegrity(original: EnvironmentView, pruned: EnvironmentView): void {
  const origMap = collectRefMap(original.nodes);
  const prunedMap = collectRefMap(pruned.nodes);
  const origOrder = collectOrderIndices(original);

  for (const [ref, entry] of prunedMap.entries()) {
    const origEntry = origMap.get(ref);
    expect(origEntry).toBeDefined();
    expect(entry.parentRef).toBe(origEntry!.parentRef);
    if (entry.node.children !== undefined) {
      let prevIdx = -1;
      for (const child of entry.node.children) {
        expect(prunedMap.has(child.ref)).toBe(true);
        const childOrigIdx = origOrder.get(child.ref)!;
        expect(childOrigIdx).toBeGreaterThan(prevIdx);
        prevIdx = childOrigIdx;
      }
    }
  }
}

function buildSmallView(totalNodes: number): EnvironmentView {
  const children: EnvironmentNode[] = [];
  for (let i = 0; i < totalNodes - 1; i += 1) {
    children.push({
      ref: `item-${i}`,
      attributes: { role: "item", label: `Entry ${i}` },
      actions: ["activate"]
    });
  }
  return {
    settled: true,
    context: { surface: "workspace" },
    nodes: [
      {
        ref: "root",
        attributes: { role: "main", label: "Workspace" },
        children
      }
    ]
  };
}

function buildLargeTableView(targetNodes: number, goalCount: number): {
  view: EnvironmentView;
  goalRefs: string[];
  modalRefs: string[];
  pinnedRef: string;
  tableRef: string;
  headerRef: string;
  totalNodes: number;
} {
  const modalRefs = ["modal-barrier", "modal-body", "modal-form", "modal-confirm", "modal-cancel"];
  const modalNode: EnvironmentNode = {
    ref: "modal-barrier",
    attributes: { role: "dialog", layer: "modal", blocking: true, label: "Confirm change" },
    children: [
      {
        ref: "modal-body",
        attributes: { role: "region", label: "Pending confirmation" },
        children: [
          {
            ref: "modal-form",
            attributes: { role: "form", label: "Approval form" },
            children: [
              { ref: "modal-confirm", attributes: { role: "button", label: "Approve" }, actions: ["activate"] },
              { ref: "modal-cancel", attributes: { role: "button", label: "Dismiss" }, actions: ["activate"] }
            ]
          }
        ]
      }
    ]
  };

  const navNodes: EnvironmentNode[] = [
    { ref: "nav-home", attributes: { role: "link", label: "Home" }, actions: ["activate"] },
    { ref: "nav-settings", attributes: { role: "link", label: "Settings" }, actions: ["activate"] }
  ];
  const headerRef = "header-row";
  const headerRow: EnvironmentNode = {
    ref: headerRef,
    attributes: { role: "header_row" },
    children: [
      { ref: "hdr-id", attributes: { role: "columnheader", label: "ID" } },
      { ref: "hdr-vendor", attributes: { role: "columnheader", label: "Vendor" } },
      { ref: "hdr-status", attributes: { role: "columnheader", label: "Status" } },
      { ref: "hdr-act", attributes: { role: "columnheader", label: "Action" } }
    ]
  };

  const fixedNodes = 1 + 1 + navNodes.length + modalRefs.length + 1 + 1 + 4;
  const rowCount = Math.floor((targetNodes - fixedNodes) / 4);
  const rows: EnvironmentNode[] = [headerRow];
  const goalRefs: string[] = [];
  const stride = Math.max(1, Math.floor((rowCount - 40) / goalCount));
  const goalRowSet = new Set<number>();
  for (let g = 0; g < goalCount; g += 1) {
    goalRowSet.add(20 + g * stride);
  }
  const pinnedRow = Math.floor(rowCount / 2) + 3;
  const pinnedRef = `row-${pinnedRow}-cell-label`;

  for (let r = 0; r < rowCount; r += 1) {
    const isGoalRow = goalRowSet.has(r);
    const labelText = isGoalRow ? `Overdue Acme Invoice #${r}` : `Standard record #${r}`;
    const statusText = isGoalRow ? "overdue" : "settled";
    if (isGoalRow) {
      goalRefs.push(`row-${r}-cell-label`);
    }
    rows.push({
      ref: `row-${r}`,
      attributes: { role: "row" },
      children: [
        { ref: `row-${r}-cell-label`, attributes: { role: "cell", label: labelText, price: `$${100 + (r % 50)}` } },
        { ref: `row-${r}-cell-status`, attributes: { role: "cell", text: statusText } },
        { ref: `row-${r}-cell-act`, attributes: { role: "cell" }, actions: ["activate"] }
      ]
    });
  }

  const tableRef = "data-table";
  const view: EnvironmentView = {
    settled: true,
    context: { surface: "ledger", viewMode: "summary" },
    nodes: [
      {
        ref: "root",
        attributes: { role: "main", label: "Ledger Root" },
        children: [
          { ref: "top-nav", attributes: { role: "navigation" }, children: navNodes },
          modalNode,
          { ref: tableRef, attributes: { role: "table", label: "Records" }, children: rows }
        ]
      }
    ]
  };
  return {
    view,
    goalRefs,
    modalRefs,
    pinnedRef,
    tableRef,
    headerRef,
    totalNodes: countAllNodes(view.nodes)
  };
}

describe("focus-cone pruning", () => {
  it("passes small views (<= 400 nodes) through untouched with mask.pruned === false", () => {
    const view100 = buildSmallView(100);
    const res100 = pruneViewToFocusCone(view100, { goalTerms: ["entry"] });
    expect(res100.view).toBe(view100);
    expect(res100.mask.pruned).toBe(false);
    expect(res100.mask.mode).toBe("full");
    expect(res100.mask.originalNodeCount).toBe(100);
    expect(res100.mask.retainedNodeCount).toBe(100);
    expect(res100.mask.prunedNodeCount).toBe(0);
    expect(res100.mask.prunedAncestorIds).toEqual([]);
    expect(res100.mask.hasOmittedInteractiveNodes).toBe(false);
    expect(res100.mask.reductionRatio).toBe(0);

    const view400 = buildSmallView(400);
    const res400 = pruneViewToFocusCone(view400, { goalTerms: ["entry"] });
    expect(res400.view).toBe(view400);
    expect(res400.mask.pruned).toBe(false);
    expect(res400.mask.originalNodeCount).toBe(400);
    expect(res400.stats.elapsedMs).toBeLessThan(10);
  });

  it("prunes >= 80% of a 10,000-node tree while keeping all goal seeds, ancestors, and modal barrier", () => {
    const built = buildLargeTableView(10_000, 20);
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["invoice", "price"],
      filter: {
        kind: "predicate",
        field: "vendor",
        operator: "contains",
        value: { kind: "literal", value: "Acme overdue" }
      }
    };

    const result = pruneViewToFocusCone(built.view, {
      goal,
      pinnedNodeIds: [built.pinnedRef]
    });
    const actualRetained = countAllNodes(result.view.nodes);
    const prunedMap = collectRefMap(result.view.nodes);

    console.info(
      `[focus-cone bench 10k] total=${built.totalNodes} retained=${actualRetained} ` +
      `reduction=${(result.mask.reductionRatio * 100).toFixed(2)}% elapsedMs=${result.stats.elapsedMs.toFixed(3)}`
    );

    expect(built.totalNodes).toBeGreaterThanOrEqual(9_990);
    expect(result.mask.pruned).toBe(true);
    expect(result.mask.mode).toBe("focused");
    expect(result.mask.retainedNodeCount).toBe(actualRetained);
    expect(result.mask.prunedNodeCount).toBe(built.totalNodes - actualRetained);
    expect(result.mask.reductionRatio).toBeGreaterThanOrEqual(0.8);
    expect(result.mask.hasOmittedInteractiveNodes).toBe(true);
    expect(result.mask.prunedAncestorIds).toContain(built.tableRef);
    expect(result.stats.elapsedMs).toBeLessThan(50);

    for (const ref of built.goalRefs) {
      expect(prunedMap.has(ref)).toBe(true);
    }
    for (const ref of built.modalRefs) {
      expect(prunedMap.has(ref)).toBe(true);
    }
    expect(prunedMap.has(built.pinnedRef)).toBe(true);
    expect(prunedMap.has(built.headerRef)).toBe(true);
    expect(prunedMap.has("row-0")).toBe(true);
    expect(prunedMap.has("nav-home")).toBe(true);
    expect(result.view.context).toEqual(built.view.context);
    expect(result.view.settled).toBe(true);
    assertTreeIntegrity(built.view, result.view);
  });

  it("prunes >= 80% of a 20,000-node tree in <50ms", () => {
    const built = buildLargeTableView(20_000, 20);
    const result = pruneViewToFocusCone(built.view, {
      goalText: "Find overdue Acme invoice",
      pinnedNodeIds: new Set<string>([built.pinnedRef])
    });
    const prunedMap = collectRefMap(result.view.nodes);

    console.info(
      `[focus-cone bench 20k] total=${built.totalNodes} retained=${result.mask.retainedNodeCount} ` +
      `reduction=${(result.mask.reductionRatio * 100).toFixed(2)}% elapsedMs=${result.stats.elapsedMs.toFixed(3)}`
    );

    expect(built.totalNodes).toBeGreaterThanOrEqual(19_990);
    expect(result.mask.pruned).toBe(true);
    expect(result.mask.reductionRatio).toBeGreaterThanOrEqual(0.8);
    expect(result.stats.elapsedMs).toBeLessThan(50);
    for (const ref of built.goalRefs) {
      expect(prunedMap.has(ref)).toBe(true);
    }
    for (const ref of built.modalRefs) {
      expect(prunedMap.has(ref)).toBe(true);
    }
    assertTreeIntegrity(built.view, result.view);
  });

  it("handles flat 10,000-root views and deep interactive trees without losing pruning ratio", () => {
    const flatNodes: EnvironmentNode[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      flatNodes.push({
        ref: `flat-${i}`,
        attributes: { role: "item", label: i === 5_000 ? "Target milestone" : `Noise ${i}` },
        actions: ["activate"]
      });
    }
    const flatView: EnvironmentView = { settled: true, nodes: flatNodes };
    const flatResult = pruneViewToFocusCone(flatView, { goalTerms: ["milestone"] });
    const flatMap = collectRefMap(flatResult.view.nodes);
    expect(flatResult.mask.pruned).toBe(true);
    expect(flatResult.mask.reductionRatio).toBeGreaterThanOrEqual(0.95);
    expect(flatMap.has("flat-0")).toBe(true);
    expect(flatMap.has("flat-5000")).toBe(true);
    expect(flatMap.has("flat-9999")).toBe(true);
    assertTreeIntegrity(flatView, flatResult.view);

    let nextId = 0;
    const makeSubtree = (depth: number): EnvironmentNode => {
      const id = nextId;
      nextId += 1;
      const children: EnvironmentNode[] = [];
      if (depth > 0) {
        for (let b = 0; b < 4; b += 1) {
          children.push(makeSubtree(depth - 1));
        }
      }
      return {
        ref: `tree-${id}`,
        attributes: { role: "item", label: id === 4_000 ? "Special beacon" : `Node ${id}` },
        actions: ["activate"],
        ...(children.length > 0 ? { children } : {})
      };
    };
    const deepView: EnvironmentView = { settled: true, nodes: [makeSubtree(6)] };
    const deepTotal = countAllNodes(deepView.nodes);
    const deepResult = pruneViewToFocusCone(deepView, { goalTerms: ["beacon"] });
    expect(deepTotal).toBe(5_461);
    expect(deepResult.mask.reductionRatio).toBeGreaterThanOrEqual(0.8);
    expect(collectRefMap(deepResult.view.nodes).has("tree-4000")).toBe(true);
    assertTreeIntegrity(deepView, deepResult.view);
  });

  it("preserves full collection rows in extraction_wide mode and returns untouched view in full mode", () => {
    const built = buildLargeTableView(1_600, 5);
    const wideResult = pruneViewToFocusCone(built.view, {
      mode: "extraction_wide",
      goalTerms: ["invoice"]
    });
    const wideMap = collectRefMap(wideResult.view.nodes);
    for (const ref of built.goalRefs) {
      expect(wideMap.has(ref)).toBe(true);
    }
    expect(wideMap.has("row-100")).toBe(true);
    expect(wideMap.has("row-250")).toBe(true);
    expect(wideResult.mask.retainedNodeCount).toBe(built.totalNodes);
    expect(wideResult.mask.pruned).toBe(false);
    expect(wideResult.mask.mode).toBe("full");

    const fullResult = pruneViewToFocusCone(built.view, {
      mode: "full",
      goalTerms: ["invoice"]
    });
    expect(fullResult.view).toBe(built.view);
    expect(fullResult.mask.pruned).toBe(false);
    expect(fullResult.mask.mode).toBe("full");
    expect(fullResult.mask.originalNodeCount).toBe(built.totalNodes);
  });

  it("never matches secret attributes or hidden interactive nodes as omitted", () => {
    const children: EnvironmentNode[] = [];
    for (let i = 0; i < 450; i += 1) {
      children.push({
        ref: `plain-${i}`,
        attributes: {
          role: "item",
          label: i === 200 ? "Secret holder" : `Row ${i}`,
          ...(i === 200 ? { note: "Classified needle", blocking: true } : {})
        },
        ...(i === 200 ? { secret: ["note", "blocking"] } : {}),
        ...(i === 210 ? { hidden: true as const, actions: ["activate"] } : {})
      });
    }
    const view: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "root", attributes: { role: "main" }, children }]
    };
    const result = pruneViewToFocusCone(view, { goalTerms: ["classified", "needle"] });
    const prunedMap = collectRefMap(result.view.nodes);
    expect(result.mask.pruned).toBe(true);
    expect(prunedMap.has("plain-200")).toBe(false);
    expect(prunedMap.has("plain-210")).toBe(false);
    expect(result.mask.hasOmittedInteractiveNodes).toBe(false);
  });

  it("retains sparse matching attribute keys without flooding on schema-wide keys", () => {
    const children: EnvironmentNode[] = [];
    for (let i = 0; i < 600; i += 1) {
      children.push({
        ref: `row-${i}`,
        attributes: {
          role: "item",
          price: `$${i}`,
          ...(i === 300 || i === 350 ? { anomalyFlag: "flagged" } : {})
        }
      });
    }
    const view: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "root", attributes: { role: "main" }, children }]
    };
    const result = pruneViewToFocusCone(view, { goalTerms: ["price", "anomalyFlag"] });
    const prunedMap = collectRefMap(result.view.nodes);
    expect(result.mask.reductionRatio).toBeGreaterThanOrEqual(0.95);
    expect(prunedMap.has("row-300")).toBe(true);
    expect(prunedMap.has("row-350")).toBe(true);
  });

  it("implements fail-closed shouldWidenFocusCone across triggers and full mode", () => {
    const focusedMask: FocusConeCompletenessMask = {
      pruned: true,
      mode: "focused",
      originalNodeCount: 10_000,
      retainedNodeCount: 300,
      prunedNodeCount: 9_700,
      prunedAncestorIds: ["data-table"],
      hasOmittedInteractiveNodes: true,
      reductionRatio: 0.97
    };
    const fullMask: FocusConeCompletenessMask = {
      ...focusedMask,
      pruned: false,
      mode: "full",
      retainedNodeCount: 10_000,
      prunedNodeCount: 0,
      prunedAncestorIds: [],
      hasOmittedInteractiveNodes: false,
      reductionRatio: 0
    };
    const prunedFullModeMask: FocusConeCompletenessMask = {
      ...focusedMask,
      mode: "full"
    };

    expect(shouldWidenFocusCone(focusedMask, { knowledgeGap: true })).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, { zeroCandidates: true })).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, { extractionRefuted: true })).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, { expectationMismatch: true })).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, "knowledgeGap")).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, "zeroCandidates")).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, "extractionRefuted")).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, "expectationMismatch")).toBe(true);
    expect(shouldWidenFocusCone(focusedMask, {})).toBe(false);
    expect(shouldWidenFocusCone(fullMask, { knowledgeGap: true })).toBe(false);
    expect(shouldWidenFocusCone(prunedFullModeMask, { extractionRefuted: true })).toBe(false);
  });

  it("extracts domain-neutral tokens and phrases from nested GoalSpecs", () => {
    const goal: GoalSpec = {
      kind: "sequence",
      steps: [
        {
          kind: "achieve_facts",
          facts: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "targetNode" },
                  { kind: "literal", value: "status" },
                  { kind: "literal", value: "Order Approved" }
                ]
              }
            }
          ]
        },
        {
          kind: "for_each",
          source: {
            kind: "extract_data",
            fields: ["unit_price", "row"],
            extraction: { sourceHint: "invoice_ledger" }
          },
          itemGoal: {
            kind: "any_of",
            alternatives: [
              {
                kind: "extract_data",
                fields: ["trackingNumber"]
              }
            ]
          }
        }
      ],
      inputBindings: { customerName: "Northwind Traders" }
    };
    const terms = extractGoalFocusTerms(goal, "Check urgent refund", ["row", "x1"]);
    expect(terms.tokens.has("order")).toBe(true);
    expect(terms.tokens.has("approved")).toBe(true);
    expect(terms.tokens.has("unit")).toBe(true);
    expect(terms.tokens.has("price")).toBe(true);
    expect(terms.tokens.has("invoice")).toBe(true);
    expect(terms.tokens.has("ledger")).toBe(true);
    expect(terms.tokens.has("tracking")).toBe(true);
    expect(terms.tokens.has("number")).toBe(true);
    expect(terms.tokens.has("northwind")).toBe(true);
    expect(terms.tokens.has("traders")).toBe(true);
    expect(terms.tokens.has("refund")).toBe(true);
    expect(terms.tokens.has("row")).toBe(true);
    expect(terms.tokens.has("x1")).toBe(true);
    expect(terms.phrases).toContain("order approved");
    expect(terms.phrases).toContain("northwind traders");
  });

  it("is deterministic and never mutates the input view", () => {
    const built = buildLargeTableView(10_000, 20);
    const snapshotBefore = JSON.stringify(built.view);
    const options = {
      goalText: "overdue Acme invoice",
      pinnedNodeIds: [built.pinnedRef]
    };
    const first = pruneViewToFocusCone(built.view, options);
    const second = pruneViewToFocusCone(built.view, options);

    expect(JSON.stringify(first.view)).toBe(JSON.stringify(second.view));
    expect(first.mask).toEqual(second.mask);
    expect(JSON.stringify(built.view)).toBe(snapshotBefore);
  });
});
