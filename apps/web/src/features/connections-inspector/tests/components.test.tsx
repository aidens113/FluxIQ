import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";
import {
  ConnectionsInspectorWorkspace,
  ItemDetailView,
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

  it("renders workspace, switches to 2D dimension projection, updates axes, and links nodes to detail pages", () => {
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
    expect(serializedInitial).toContain("/connections/concept%3Adrinkware");

    // Switch to 2D Dimension Projection mode
    const projectionTab = renderer.root.findByProps({
      children: "2D Dimension Projection"
    });
    act(() => {
      projectionTab.props.onClick();
    });

    const xAxisSelect = renderer.root.findByProps({
      "aria-label": "X-Axis Dimension"
    });
    const yAxisSelect = renderer.root.findByProps({
      "aria-label": "Y-Axis Dimension"
    });
    expect(xAxisSelect.props.value).toBe("layer");
    expect(yAxisSelect.props.value).toBe("degree");

    act(() => {
      xAxisSelect.props.onChange({ target: { value: "evidenceGrade" } });
      yAxisSelect.props.onChange({ target: { value: "supportCount" } });
    });

    const updatedText = JSON.stringify(renderer.toJSON());
    expect(updatedText).toContain("Evidence Grade");
    expect(updatedText).toContain("Support Count");

    // Switch to Contrastive Proof Trees tab
    const proofsTab = renderer.root.findAllByType("button").find((btn) =>
      String(btn.props.children).includes("Contrastive Proof Trees")
    );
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
    const markup = renderToStaticMarkup(
      createElement(ProofTreePanel, { proofTrees })
    );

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
  });
});
