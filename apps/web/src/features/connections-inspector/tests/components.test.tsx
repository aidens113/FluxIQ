import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";
import {
  ConnectionsInspectorWorkspace,
  ItemDetailView,
  ModelSearchBox,
  ProofTreePanel
} from "..";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(element: ReturnType<typeof createElement>): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  return renderer;
}

describe("connections-inspector components", () => {
  const service = createDefaultConnectionsInspectorService();
  const snapshot = service.getGraphSnapshot();
  const proofTrees = service.listProofTrees();
  const verification = service.getVerificationSummary();

  it("defaults to 3D Constellation, switches to 3D Cube with Z-axis, supports node/edge discovery, and 2D/Proofs tabs", () => {
    const renderer = render(
      createElement(ConnectionsInspectorWorkspace, {
        initialSnapshot: snapshot,
        proofTrees,
        verification
      })
    );

    const serializedInitial = JSON.stringify(renderer.toJSON());
    expect(serializedInitial).toContain("Symbolic Connections Inspector");
    expect(serializedInitial).toContain("Static Verifier: Passed");
    expect(serializedInitial).toContain("3D Constellation");
    expect(serializedInitial).toContain("Discovery Drawer");
    expect(serializedInitial).toContain("Syntax & Predicate Guide");
    expect(serializedInitial).toContain("/connections/");

    // Switch to 3D Dimension Cube mode and verify X, Y, Z selectors
    const cubeTab = renderer.root.findByProps({ children: "3D Dimension Cube" });
    act(() => {
      cubeTab.props.onClick();
    });

    const xAxisSelect = renderer.root.findByProps({ "aria-label": "X-Axis Dimension" });
    const yAxisSelect = renderer.root.findByProps({ "aria-label": "Y-Axis Dimension" });
    const zAxisSelect = renderer.root.findByProps({ "aria-label": "Z-Axis Dimension" });
    expect(xAxisSelect.props.value).toBe("layer");
    expect(yAxisSelect.props.value).toBe("degree");
    expect(zAxisSelect.props.value).toBe("specificity");

    act(() => {
      xAxisSelect.props.onChange({ target: { value: "evidenceGrade" } });
      yAxisSelect.props.onChange({ target: { value: "supportCount" } });
      zAxisSelect.props.onChange({ target: { value: "distinctContextCount" } });
    });

    const cubeUpdated = JSON.stringify(renderer.toJSON());
    expect(cubeUpdated).toContain("Evidence Grade");
    expect(cubeUpdated).toContain("Support Count");
    expect(cubeUpdated).toContain("Distinct Contexts");

    // Click Focus on a landmark node -> enters Node Discovery mode with Open Full Fact Page link
    const focusButton = renderer.root
      .findAllByType("button")
      .find((btn) => Array.isArray(btn.props.children) && btn.props.children.includes("Focus"));
    expect(focusButton).toBeDefined();
    act(() => {
      focusButton!.props.onClick();
    });

    const nodeDiscoveryText = JSON.stringify(renderer.toJSON());
    expect(nodeDiscoveryText).toContain("Node Discovery");
    expect(nodeDiscoveryText).toContain("Open Full Fact Page");
    expect(nodeDiscoveryText).toContain("Incoming Connections");
    expect(nodeDiscoveryText).toContain("Outgoing Connections");

    // Click an edge chip inside Node Discovery -> enters Edge Discovery mode
    const inspectEdgeBtn = renderer.root
      .findAllByType("button")
      .find((btn) => btn.props.title === "Inspect this edge");
    expect(inspectEdgeBtn).toBeDefined();
    act(() => {
      inspectEdgeBtn!.props.onClick();
    });

    const edgeDiscoveryText = JSON.stringify(renderer.toJSON());
    expect(edgeDiscoveryText).toContain("Edge Discovery");
    expect(edgeDiscoveryText).toContain("Source Node");
    expect(edgeDiscoveryText).toContain("Target Node");
    expect(edgeDiscoveryText).toContain("Focus in 3D");

    // Switch to 2D Dimension Projection mode
    const projectionTab = renderer.root.findByProps({ children: "2D Dimension Projection" });
    act(() => {
      projectionTab.props.onClick();
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("Projection axes");

    // Switch to Contrastive Proof Trees tab
    const proofsTab = renderer.root
      .findAllByType("button")
      .find((btn) => String(btn.props.children).includes("Contrastive Proof Trees"));
    expect(proofsTab).toBeDefined();
    act(() => {
      proofsTab?.props.onClick();
    });

    const proofsText = JSON.stringify(renderer.toJSON());
    expect(proofsText).toContain("Contrastive Proof Tree Inspector");
    expect(proofsText).toContain("ScoreBreakdown Formula");
    expect(proofsText).toContain("l2.transition.activate-add-to-cart");
  });

  it("renders ProofTreePanel with score breakdown terms, derivation chain, and contrastive runner-ups", () => {
    const markup = renderToStaticMarkup(createElement(ProofTreePanel, { proofTrees }));

    expect(markup).toContain("fluxiq.connections.score.v1");
    expect(markup).toContain("distinctContextCount");
    expect(markup).toContain("logicalCounterexampleCount");
    expect(markup).toContain("Supporting Derivation Chain");
    expect(markup).toContain("Contrastive Runner-Ups");
    expect(markup).toContain("Outranked");
    expect(markup).toContain("Needs Refinement");
    expect(markup).toContain("Precondition Unknown");
  });

  it("renders ItemDetailView for transition rules and method chunks with metrics, connections, and proof occurrences", () => {
    const transitionDetail = service.getItemDetail("l2.transition.activate-add-to-cart");
    expect(transitionDetail).toBeDefined();

    const transitionMarkup = renderToStaticMarkup(
      createElement(ItemDetailView, { response: transitionDetail! })
    );
    expect(transitionMarkup).toContain("TransitionRule (WHEN / DO / EXPECT)");
    expect(transitionMarkup).toContain("Perform action");
    expect(transitionMarkup).toContain("Syntax &amp; Predicate Guide");
    expect(transitionMarkup).toContain("?name:type");
    expect(transitionMarkup).toContain("Multi-Dimensional Metrics");
    expect(transitionMarkup).toContain("Incoming Connections");
    expect(transitionMarkup).toContain("Outgoing Connections");
    expect(transitionMarkup).toContain("Contrastive Proof Tree Occurrences");
    expect(transitionMarkup).toContain("Winner");
    expect(transitionMarkup).toContain("/connections/");

    const chunkDetail = service.getItemDetail("l2_5.method.acquire-available-drinkware");
    expect(chunkDetail).toBeDefined();
    const chunkMarkup = renderToStaticMarkup(
      createElement(ItemDetailView, { response: chunkDetail! })
    );
    expect(chunkMarkup).toContain("MethodRule Chunk Definition");
    expect(chunkMarkup).toContain("nodes/acquire-available-drinkware");
    expect(chunkMarkup).toContain("Derived From Primitive Rules");

    // Verify lexicon provenance (source & license) renders cleanly for typed DB items
    const lexDetail = service.getItemDetail("l1.lex.add_to_cart");
    if (lexDetail !== undefined) {
      const lexMarkup = renderToStaticMarkup(createElement(ItemDetailView, { response: lexDetail }));
      expect(lexMarkup).toContain("Lexicon Grounding Definition");
    }
  });

  it("renders ModelSearchBox truncation estimates, mode, latency, and direct detail links", async () => {
    const renderer = render(
      createElement(ModelSearchBox, {
        totals: { totalFacts: 210_668, totalLexicon: 116_052, totalRules: 85 },
        loadingId: null,
        error: null,
        onSearch: async () => ({
          items: [
            { id: "concept:checkout", kind: "concept", label: "checkout", layer: "l1_global" },
            { id: "l1:f:0", kind: "fact", label: "is_a(mug, drinkware)", layer: "l1_global" }
          ],
          totalCount: 2,
          totalCountEstimate: 4800,
          isTruncated: true,
          mode: "trigram",
          elapsedUs: 120
        }),
        onOpen: () => {}
      })
    );

    const input = renderer.root.findByType("input");
    act(() => {
      input.props.onChange({ target: { value: "ing" } });
    });

    const form = renderer.root.findByType("form");
    await act(async () => {
      await form.props.onSubmit({ preventDefault: () => {} });
    });

    const serialized = JSON.stringify(renderer.toJSON());
    expect(serialized).toContain("210,668");
    expect(serialized).toContain("116,052");
    expect(serialized).toContain("4,800");
    expect(serialized).toContain("truncated slice");
    expect(serialized).toContain("trigram");
    expect(serialized).toContain("0.12 ms");
    expect(serialized).toContain("/connections/l1%3Af%3A0");
  });
});
