import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgePackDigestInput,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  detectExploratoryProbeProgress,
  selectDisclosureProbeCandidate,
  selectKeyboardProbeCandidate
} from "../disclosure-probe.ts";
import { runSymbolicFluxNode, type ExploratoryProgressSample } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const whenClause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom });

function buildProbeEnv(options: { readonly includeKeypress?: boolean; readonly includeBack?: boolean } = {}) {
  return defineEnvironment({
    id: "active-exploration-test-env",
    title: "Active Exploration Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      placeholder: { weight: 2, compare: "text" },
      value: { state: true },
      closed: { state: true, modelFormat: "flag" },
      open: { state: true, modelFormat: "flag" },
      focused: { state: true, modelFormat: "flag" },
      modal: { state: true, modelFormat: "flag" },
      view_state: { state: true }
    },
    identity: { idFrom: ["role", "kind", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      click: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view"
      },
      ...(options.includeKeypress !== false
        ? {
            keypress: {
              description: "Send a keyboard key.",
              params: z.object({ key: z.string(), target: environmentNodeId().optional() }),
              returns: "view"
            }
          }
        : {}),
      ...(options.includeBack !== false
        ? {
            back: {
              description: "Return to previous view.",
              params: z.object({}),
              returns: "view"
            }
          }
        : {})
    },
    guidance: { instructions: "Explore safely using disclosures and reversible keys." },
    words: { view: "screen", node: "item" }
  });
}

function buildKb(env: ReturnType<typeof buildProbeEnv>, rules: readonly TransitionRule[] = []) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "test.active-exploration.l2",
    version: "0.1.0",
    name: "Active Exploration Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  return compileKnowledgeBase(
    [FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }],
    env
  );
}

function ingest(env: ReturnType<typeof buildProbeEnv>, kb: ReturnType<typeof buildKb>, view: EnvironmentView, goal: GoalSpec) {
  const wm = ingestEnvironmentView({ environment: env, view, lexicon: kb.lexicon, viewSequence: 0, observedAtMs: 1_000 });
  const inf = runStratifiedInference({
    kb,
    workingMemory: wm,
    ...(goal.inputBindings !== undefined ? { inputBindings: goal.inputBindings } : {})
  });
  return { wm, inf };
}

describe("active safe exploration: disclosures, keyboard probes, progress detection, and rollback", () => {
  it("probes closed=true and kind=summary (open!=true) toggles while skipping open=true summary toggles", () => {
    const env = buildProbeEnv({ includeKeypress: false, includeBack: false });
    const kb = buildKb(env);
    const goal: GoalSpec = {
      id: "nav-filter",
      kind: "achieve_facts",
      inputBindings: { navCategory: "Books" },
      facts: [whenClause(atom("view_state", lit("books")))]
    };

    const closedState = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "toggle-closed", attributes: { kind: "button", label: "Sections", closed: true }, actions: ["click"] }]
    }, goal);
    const closedPick = selectDisclosureProbeCandidate({
      environment: env, workingMemory: closedState.wm, inferenceState: closedState.inf, goal, triedProbeKeys: new Set()
    });
    expect(closedPick?.action).toBe("click");
    expect(closedPick?.targetNodeId).toBeDefined();

    const summaryClosed = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "summary-closed", attributes: { kind: "summary", label: "Filters", open: false }, actions: ["click"] }]
    }, goal);
    const summaryPick = selectDisclosureProbeCandidate({
      environment: env, workingMemory: summaryClosed.wm, inferenceState: summaryClosed.inf, goal, triedProbeKeys: new Set()
    });
    expect(summaryPick?.action).toBe("click");
    expect(summaryPick?.targetNodeId).toBeDefined();

    const summaryOpen = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "summary-open", attributes: { kind: "summary", label: "Filters", open: true }, actions: ["click"] }]
    }, goal);
    const openPick = selectDisclosureProbeCandidate({
      environment: env, workingMemory: summaryOpen.wm, inferenceState: summaryOpen.inf, goal, triedProbeKeys: new Set()
    });
    expect(openPick).toBeUndefined();
  });

  it("relaxes disclosure probing for extract_data, sequence, and for_each when matching goal/site tokens or inside header/toolbar", () => {
    const env = buildProbeEnv({ includeKeypress: false, includeBack: false });
    const kb = buildKb(env);
    const extractGoal: GoalSpec = { id: "extract-prices", kind: "extract_data", fields: ["price", "title"] };

    // Inside header/toolbar -> eligible.
    const headerState = ingest(env, kb, {
      settled: true,
      nodes: [{
        ref: "hdr",
        attributes: { role: "toolbar", label: "Tools" },
        children: [{ ref: "collapsed-in-hdr", attributes: { kind: "button", label: "More", closed: true }, actions: ["click"] }]
      }]
    }, extractGoal);
    expect(selectDisclosureProbeCandidate({
      environment: env, workingMemory: headerState.wm, inferenceState: headerState.inf, goal: extractGoal, triedProbeKeys: new Set()
    })).toBeDefined();

    // Matches goal token outside header -> eligible.
    const matchingState = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "price-toggle", attributes: { kind: "summary", label: "Price breakdown", open: false }, actions: ["click"] }]
    }, extractGoal);
    expect(selectDisclosureProbeCandidate({
      environment: env, workingMemory: matchingState.wm, inferenceState: matchingState.inf, goal: extractGoal, triedProbeKeys: new Set()
    })).toBeDefined();

    // Unrelated outside header/toolbar -> skipped.
    const unrelatedState = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "misc", attributes: { kind: "summary", label: "Legal footnote", open: false }, actions: ["click"] }]
    }, extractGoal);
    expect(selectDisclosureProbeCandidate({
      environment: env, workingMemory: unrelatedState.wm, inferenceState: unrelatedState.inf, goal: extractGoal, triedProbeKeys: new Set()
    })).toBeUndefined();

    // for_each + header toggle -> eligible.
    const forEachGoal: GoalSpec = {
      id: "each-item",
      kind: "for_each",
      source: extractGoal,
      itemGoal: { id: "read-item", kind: "achieve_facts", facts: [whenClause(atom("view_state", lit("detail")))] }
    };
    const forEachState = ingest(env, kb, {
      settled: true,
      nodes: [{
        ref: "top-header",
        attributes: { role: "header", label: "Top" },
        children: [{ ref: "menu-btn", attributes: { kind: "button", label: "Explore", closed: true }, actions: ["click"] }]
      }]
    }, forEachGoal);
    expect(selectDisclosureProbeCandidate({
      environment: env, workingMemory: forEachState.wm, inferenceState: forEachState.inf, goal: forEachGoal, triedProbeKeys: new Set()
    })).toBeDefined();
  });

  it("selects safe Escape, Enter, and / keyboard probes under their preconditions and blocks them on auth gates", () => {
    const env = buildProbeEnv();
    const kb = buildKb(env);
    const searchGoal: GoalSpec = {
      id: "search-items",
      kind: "achieve_facts",
      inputBindings: { searchQuery: "widgets" },
      facts: [whenClause(atom("view_state", lit("search_results")))]
    };

    // 1. Escape on active overlay/dialog.
    const overlayState = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "dlg", attributes: { role: "dialog", label: "Notice", modal: true } }]
    }, searchGoal);
    expect(selectKeyboardProbeCandidate({
      environment: env, workingMemory: overlayState.wm, inferenceState: overlayState.inf, goal: searchGoal, triedProbeKeys: new Set()
    })?.params).toEqual({ key: "Escape" });

    // 2. Enter on search field already holding searchQuery when search_results is unknown.
    const populatedSearch = ingest(env, kb, {
      settled: true,
      nodes: [{
        ref: "q-input",
        attributes: { role: "searchbox", label: "Search", value: "widgets" },
        actions: ["keypress"]
      }]
    }, searchGoal);
    const enterPick = selectKeyboardProbeCandidate({
      environment: env, workingMemory: populatedSearch.wm, inferenceState: populatedSearch.inf, goal: searchGoal, triedProbeKeys: new Set()
    });
    expect(enterPick?.params).toEqual({ key: "Enter" });
    expect(enterPick?.targetNodeId).toBeDefined();

    // Enter skipped when search_results is already known true.
    const resultsAlreadyOpen = ingest(env, kb, {
      settled: true,
      nodes: [
        { ref: "q-input", attributes: { role: "searchbox", label: "Search", value: "widgets" }, actions: ["keypress"] },
        { ref: "res", attributes: { role: "status", label: "Results", view_state: "search_results" } }
      ]
    }, searchGoal);
    const resultsWithFact = {
      ...resultsAlreadyOpen.inf,
      derivedFactsByPredicate: new Map([
        ...resultsAlreadyOpen.inf.derivedFactsByPredicate,
        ["view_state", [{ id: "df-res", ruleId: "r-res", stratum: 0, bindings: {}, derivationStep: { id: "ds-res", kind: "fact", sourceId: "r-res", atom: atom("view_state", lit("search_results")), truth: "true" }, predicate: "view_state", args: [lit("search_results")], truth: "true", layer: "l2_environment", evidenceGrade: "observed_fact", supportingIds: [] }]]
      ])
    };
    expect(selectKeyboardProbeCandidate({
      environment: env, workingMemory: resultsAlreadyOpen.wm, inferenceState: resultsWithFact, goal: searchGoal, triedProbeKeys: new Set()
    })).toBeUndefined();

    // 3. "/" when searchQuery bound, no search field exists, and no text field is focused.
    const noSearchState = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "hdr", attributes: { role: "heading", label: "Catalog" } }]
    }, searchGoal);
    expect(selectKeyboardProbeCandidate({
      environment: env, workingMemory: noSearchState.wm, inferenceState: noSearchState.inf, goal: searchGoal, triedProbeKeys: new Set()
    })?.params).toEqual({ key: "/" });

    // "/" blocked when a text field is focused.
    const focusedTextState = ingest(env, kb, {
      settled: true,
      nodes: [{ ref: "note", attributes: { role: "textbox", label: "Notes", focused: true } }]
    }, searchGoal);
    expect(selectKeyboardProbeCandidate({
      environment: env, workingMemory: focusedTextState.wm, inferenceState: focusedTextState.inf, goal: searchGoal, triedProbeKeys: new Set()
    })).toBeUndefined();

    // Auth gate blocks Escape, Enter, and "/".
    const authInf = {
      ...overlayState.inf,
      derivedFactsByPredicate: new Map([
        ...overlayState.inf.derivedFactsByPredicate,
        ["view_state", [{ id: "df-auth", ruleId: "r-auth", stratum: 0, bindings: {}, derivationStep: { id: "ds-auth", kind: "fact", sourceId: "r-auth", atom: atom("view_state", lit("auth_view")), truth: "true" }, predicate: "view_state", args: [lit("auth_view")], truth: "true", layer: "l2_environment", evidenceGrade: "observed_fact", supportingIds: [] }]]
      ])
    };
    expect(selectKeyboardProbeCandidate({
      environment: env, workingMemory: overlayState.wm, inferenceState: authInf, goal: searchGoal, triedProbeKeys: new Set()
    })).toBeUndefined();
  });

  it("scores semantic progress rather than raw stateSignature noise and flags unrelated overlays or URL changes", () => {
    const env = buildProbeEnv();
    const kb = buildKb(env);
    const goal: GoalSpec = {
      id: "find-items",
      kind: "extract_data",
      inputBindings: { searchQuery: "desk" },
      fields: ["title", "price"]
    };

    const before = ingest(env, kb, {
      settled: true,
      context: { url: "https://shop-a.example/home" },
      nodes: [{ ref: "tick", attributes: { role: "status", label: "Tick 1" } }]
    }, goal);

    // Pure stateSignature noise -> progressed: false.
    const noisyAfter = ingest(env, kb, {
      settled: true,
      context: { url: "https://shop-a.example/home" },
      nodes: [{ ref: "tick", attributes: { role: "status", label: "Tick 2" } }]
    }, goal);
    const noisyDelta = detectExploratoryProbeProgress({
      beforeMemory: before.wm, afterMemory: noisyAfter.wm, beforeInference: before.inf, afterInference: noisyAfter.inf,
      goal, probeAction: "click", probeParams: {}, isDisclosureProbe: true
    });
    expect(noisyDelta.progressed).toBe(false);
    expect(noisyDelta.openedUnrelatedOverlay).toBe(false);
    expect(noisyDelta.urlChanged).toBe(false);

    // New repeating rows + new search box -> progressed: true.
    const richAfter = ingest(env, kb, {
      settled: true,
      context: { url: "https://shop-a.example/home" },
      nodes: [
        { ref: "search", attributes: { role: "searchbox", label: "Search" } },
        { ref: "r1", attributes: { role: "listitem", label: "Desk A" } },
        { ref: "r2", attributes: { role: "listitem", label: "Desk B" } }
      ]
    }, goal);
    const richDelta = detectExploratoryProbeProgress({
      beforeMemory: before.wm, afterMemory: richAfter.wm, beforeInference: before.inf, afterInference: richAfter.inf,
      goal, probeAction: "keypress", probeParams: { key: "/" }, isDisclosureProbe: false
    });
    expect(richDelta.progressed).toBe(true);
    expect(richDelta.reasons).toContain("new_search_or_text_field");
    expect(richDelta.reasons).toContain("new_repeating_list_or_rows");

    // Unrelated modal -> openedUnrelatedOverlay: true, progressed: false.
    const modalAfter = ingest(env, kb, {
      settled: true,
      context: { url: "https://shop-a.example/home" },
      nodes: [{ ref: "promo", attributes: { role: "dialog", label: "Accept cookies", modal: true } }]
    }, goal);
    const modalDelta = detectExploratoryProbeProgress({
      beforeMemory: before.wm, afterMemory: modalAfter.wm, beforeInference: before.inf, afterInference: modalAfter.inf,
      goal, probeAction: "click", probeParams: {}, isDisclosureProbe: true
    });
    expect(modalDelta.progressed).toBe(false);
    expect(modalDelta.openedUnrelatedOverlay).toBe(true);
  });

  it("rolls back unrelated popovers via Escape, rolls back zero-progress URL changes via back, and emits onExploratoryProgress on real progress", async () => {
    const env = buildProbeEnv();
    const kb = buildKb(env);
    const goal: GoalSpec = {
      id: "nav-books",
      kind: "achieve_facts",
      inputBindings: { navCategory: "Books" },
      facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("view_state"), lit("books")))]
    };

    // Case 1: Disclosure probe opens unrelated modal -> Escape rollback, 0 recordings, 0 progress callbacks.
    const escCalls: string[] = [];
    const escProgress: ExploratoryProgressSample[] = [];
    let modalOpen = false;
    const escOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        context: { url: "https://site-a.example/" },
        nodes: [
          { ref: "menu-btn", attributes: { kind: "button", label: "Browse", closed: true }, actions: ["click"] },
          ...(modalOpen ? [{ ref: "cookie-modal", attributes: { role: "dialog", label: "Accept cookies", modal: true } }] : [])
        ]
      }),
      dispatch: (req) => {
        escCalls.push(`${req.action}:${String(req.params.key ?? req.targetRef ?? "")}`);
        if (req.action === "click") modalOpen = true;
        if (req.action === "keypress" && req.params.key === "Escape") modalOpen = false;
        return {
          ok: true,
          view: {
            settled: true,
            context: { url: "https://site-a.example/" },
            nodes: [
              { ref: "menu-btn", attributes: { kind: "button", label: "Browse", closed: true }, actions: ["click"] },
              ...(modalOpen ? [{ ref: "cookie-modal", attributes: { role: "dialog", label: "Accept cookies", modal: true } }] : [])
            ]
          }
        };
      },
      onExploratoryProgress: (sample) => {
        escProgress.push(sample);
      }
    });
    expect(escOutcome.status).toBe("waiting_for_person");
    expect(escCalls).toEqual(["click:menu-btn", "keypress:Escape"]);
    expect(escOutcome.recordings).toHaveLength(0);
    expect(escProgress).toHaveLength(0);

    // Case 2: Disclosure probe changes URL with zero progress -> back rollback, 0 recordings.
    const backCalls: string[] = [];
    let currentUrl = "https://site-a.example/home";
    const backOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        context: { url: currentUrl },
        nodes: [{ ref: "menu-btn", attributes: { kind: "button", label: "Browse", closed: true }, actions: ["click"] }]
      }),
      dispatch: (req) => {
        backCalls.push(req.action);
        if (req.action === "click") currentUrl = "https://site-a.example/unrelated";
        if (req.action === "back") currentUrl = "https://site-a.example/home";
        return {
          ok: true,
          view: {
            settled: true,
            context: { url: currentUrl },
            nodes: [{ ref: "menu-btn", attributes: { kind: "button", label: "Browse", closed: true }, actions: ["click"] }]
          }
        };
      }
    });
    expect(backOutcome.status).toBe("waiting_for_person");
    expect(backCalls).toEqual(["click", "back"]);
    expect(backOutcome.recordings).toHaveLength(0);

    // Case 3: Real progress invokes onExploratoryProgress with pre-probe beforeView and progressReasons.
    const openBooksRule: TransitionRule = {
      kind: "transition",
      id: "l2.trans.open-books",
      name: "Open Books",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 5, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0,
        specificity: 3, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["t"], logicalCounterexampleIds: [], source: "t"
      },
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("node_attr", v("l", "nodeId"), lit("label"), lit("Books"))),
        whenClause(atom("offers_action", v("l", "nodeId"), lit("click")))
      ],
      do: { action: "click", target: v("l", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };
    const kbWithRule = buildKb(env, [openBooksRule]);
    let menuExpanded = false;
    let onBooks = false;
    const progressSamples: ExploratoryProgressSample[] = [];
    const viewForCase3 = (): EnvironmentView => ({
      settled: true,
      context: { url: "https://site-a.example/catalog" },
      nodes: onBooks
        ? [{ ref: "books-done", attributes: { role: "status", label: "Books", view_state: "books" } }]
        : [
            { ref: "browse-btn", attributes: { kind: "summary", label: "Browse", open: menuExpanded }, actions: ["click"] },
            ...(menuExpanded ? [{ ref: "books-link", attributes: { role: "link", kind: "link", label: "Books" }, actions: ["click"] }] : [])
          ]
    });
    const okOutcome = await runSymbolicFluxNode({
      environment: env,
      kb: kbWithRule,
      goal,
      verifyOffline: () => ({ ok: true }),
      getView: viewForCase3,
      dispatch: (req) => {
        if (req.targetRef === "browse-btn") menuExpanded = true;
        if (req.targetRef === "books-link") onBooks = true;
        return { ok: true, view: viewForCase3() };
      },
      onExploratoryProgress: (sample) => {
        progressSamples.push(sample);
      }
    });
    expect(okOutcome.status).toBe("achieved");
    expect(progressSamples).toHaveLength(1);
    expect(progressSamples[0]?.probeKind).toBe("disclosure");
    expect(progressSamples[0]?.progressReasons).toContain("goal_matching_node_appeared");
    expect(progressSamples[0]?.beforeStateSignature).not.toBe(progressSamples[0]?.afterStateSignature);
    expect(progressSamples[0]?.inputBindings).toEqual({ navCategory: "Books" });
  });
});
