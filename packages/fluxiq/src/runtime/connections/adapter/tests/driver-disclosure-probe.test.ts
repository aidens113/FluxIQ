import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { runSymbolicFluxNode } from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function buildDisclosureTestEnv(options: {
  readonly lasting?: "money" | "change" | "send" | "delete";
  readonly consequences?: "declared";
  readonly explorable?: boolean;
  readonly blockLabel?: string;
} = {}) {
  return defineEnvironment({
    id: "disclosure-probe-test-env",
    title: "Disclosure Probe Test Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      closed: { state: true, modelFormat: "flag" },
      expanded: { state: true, modelFormat: "flag" },
      haspopup: { state: true },
      view_state: { state: true }
    },
    identity: {
      idFrom: ["role", "kind", "label"],
      sameNodeAt: 0.7,
      ambiguousWithin: 0.1
    },
    actions: {
      click: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        ...(options.lasting !== undefined ? { lasting: options.lasting } : {}),
        ...(options.consequences !== undefined ? { consequences: options.consequences } : {}),
        ...(options.explorable !== undefined ? { explorable: options.explorable } : {})
      },
      read: {
        description: "Read a node.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        explorable: true
      }
    },
    ...(options.blockLabel !== undefined
      ? {
          lastingAct: (call) => {
            const label = call.nodes.target?.label;
            return label === options.blockLabel ? "change" : undefined;
          }
        }
      : {}),
    guidance: { instructions: "Open collapsed navigation disclosures to reveal hidden items." },
    words: { view: "screen", node: "item" }
  });
}

function buildNavKb(
  env: ReturnType<typeof buildDisclosureTestEnv>,
  extraFacts: KnowledgePackDigestInput["facts"] = []
) {
  const clickPopularRule: TransitionRule = {
    kind: "transition",
    id: "l2.trans.open-nav-popular",
    name: "Open Popular navigation link",
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 10,
      distinctContextCount: 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 4,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["disclosure-probe-test"],
      logicalCounterexampleIds: [],
      source: "disclosure-probe-test"
    },
    when: [
      whenClause(atom("active_goal_kind", lit("achieve_facts"))),
      whenClause(atom("node_attr", v("link", "nodeId"), lit("role"), lit("link"))),
      whenClause(atom("node_attr", v("link", "nodeId"), lit("label"), lit("Popular"))),
      whenClause(atom("offers_action", v("link", "nodeId"), lit("click")))
    ],
    do: { action: "click", target: v("link", "nodeId") },
    expect: [],
    safety: "read_only",
    enabled: true
  };

  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "test.disclosure-probe.l2",
    version: "0.1.0",
    name: "Disclosure Probe Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [...extraFacts],
    lexicon: [],
    rules: [clickPopularRule]
  };
  return compileKnowledgeBase(
    [FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }],
    env
  );
}

const POPULAR_GOAL: GoalSpec = {
  id: "nav-to-popular",
  kind: "achieve_facts",
  inputBindings: { navCategory: "Popular" },
  facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("view_state"), lit("popular")))]
};

describe("Symbolic FluxNode driver safe read-only disclosure probing", () => {
  it("opens a collapsed Browse disclosure button to reveal Popular and achieves the goal with 0 LLM calls", async () => {
    const env = buildDisclosureTestEnv();
    const kb = buildNavKb(env);
    let menuOpen = false;
    let onPopular = false;
    const dispatchedRefs: string[] = [];
    const gapSources: string[] = [];

    const currentView = (): EnvironmentView => {
      if (onPopular) {
        return {
          settled: true,
          nodes: [{ ref: "popular-heading", attributes: { role: "status", label: "Popular", view_state: "popular" } }]
        };
      }
      return {
        settled: true,
        nodes: [
          {
            ref: "browse-btn",
            attributes: { role: "button", kind: "button", label: "Browse", closed: true },
            actions: ["click"]
          },
          ...(menuOpen
            ? [
                {
                  ref: "popular-link",
                  attributes: { role: "link", kind: "link", label: "Popular" },
                  actions: ["click"]
                }
              ]
            : [])
        ]
      };
    };

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: POPULAR_GOAL,
      getView: currentView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        if (req.targetRef === "browse-btn") {
          menuOpen = true;
        } else if (req.targetRef === "popular-link") {
          onPopular = true;
        }
        return { ok: true, view: currentView() };
      },
      onGapResolution: (resolution) => {
        if (resolution.status === "resolved") gapSources.push(resolution.source);
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.llmCalls).toBe(0);
    expect(outcome.teacherCalls).toBe(0);
    expect(gapSources).toEqual(["safe_probe"]);
    expect(dispatchedRefs).toEqual(["browse-btn", "popular-link"]);
    expect(outcome.recordings[0]?.action.safety).toBe("read_only");
  });

  it("supports expanded=false, kind=summary, haspopup, and label-only disclosure buttons, and resets probe progress across nested disclosures", async () => {
    const env = buildDisclosureTestEnv();
    const kb = buildNavKb(env);
    let level = 0;
    const dispatchedRefs: string[] = [];

    const currentView = (): EnvironmentView => {
      if (level === 3) {
        return {
          settled: true,
          nodes: [{ ref: "done", attributes: { role: "status", label: "Popular", view_state: "popular" } }]
        };
      }
      if (level === 2) {
        return {
          settled: true,
          nodes: [
            { ref: "popular-link", attributes: { role: "link", kind: "link", label: "Popular" }, actions: ["click"] }
          ]
        };
      }
      if (level === 1) {
        return {
          settled: true,
          nodes: [
            { ref: "categories-btn", attributes: { role: "button", kind: "button", label: "Categories" }, actions: ["click"] }
          ]
        };
      }
      return {
        settled: true,
        nodes: [
          { ref: "summary-toggle", attributes: { role: "button", kind: "summary", label: "Sections", expanded: false }, actions: ["click"] }
        ]
      };
    };

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: POPULAR_GOAL,
      getView: currentView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        level += 1;
        return { ok: true, view: currentView() };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.llmCalls).toBe(0);
    expect(dispatchedRefs).toEqual(["summary-toggle", "categories-btn", "popular-link"]);

    // Verify truthy haspopup triggers disclosure probing too.
    let popupOpen = false;
    const popupOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: { ...POPULAR_GOAL, inputBindings: { targetSection: "Popular" } },
      getView: () => ({
        settled: true,
        nodes: popupOpen
          ? [{ ref: "done", attributes: { role: "status", label: "Popular", view_state: "popular" } }]
          : [{ ref: "popup-btn", attributes: { role: "button", kind: "button", label: "Explore", haspopup: "menu" }, actions: ["click"] }]
      }),
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        if (req.targetRef === "popup-btn") popupOpen = true;
        return {
          ok: true,
          view: {
            settled: true,
            nodes: [{ ref: "done", attributes: { role: "status", label: "Popular", view_state: "popular" } }]
          }
        };
      }
    });
    expect(popupOutcome.status).toBe("achieved");
    expect(popupOutcome.llmCalls).toBe(0);
  });

  it("never disclosure-probes destructive, auth, cart, checkout, submit, publish, or consent controls even when closed or expanded=false", async () => {
    const env = buildDisclosureTestEnv();
    const kb = buildNavKb(env);
    const dispatchedRefs: string[] = [];
    const blockedLabels = [
      "Delete",
      "Remove",
      "Buy",
      "Add to Cart",
      "Checkout",
      "Sign In",
      "Log In",
      "Submit",
      "Publish",
      "Accept Cookies"
    ];

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: POPULAR_GOAL,
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        nodes: blockedLabels.map((label, index) => ({
          ref: `blocked-${String(index)}`,
          attributes: {
            role: "button",
            kind: "button",
            label,
            closed: true,
            expanded: false
          },
          actions: ["click"]
        }))
      }),
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        return { ok: true };
      }
    });

    expect(outcome.status).toBe("waiting_for_person");
    expect(dispatchedRefs).toEqual([]);
  });

  it("respects action safety metadata, deduplicates per node+view, ignores non-nav goals, and skips already-expanded toggles", async () => {
    // 1. Lasting / consequences / explorable=false / lastingAct / KB action_risk="reversible" all refuse disclosure probing.
    const unsafeEnvs = [
      buildDisclosureTestEnv({ lasting: "change" }),
      buildDisclosureTestEnv({ consequences: "declared" }),
      buildDisclosureTestEnv({ explorable: false }),
      buildDisclosureTestEnv({ blockLabel: "Browse" })
    ];
    for (const unsafeEnv of unsafeEnvs) {
      const dispatched: string[] = [];
      const res = await runSymbolicFluxNode({
        environment: unsafeEnv,
        kb: buildNavKb(unsafeEnv),
        goal: POPULAR_GOAL,
        options: { teacherOnGap: "off" },
        getView: () => ({
          settled: true,
          nodes: [
            { ref: "browse-btn", attributes: { role: "button", kind: "button", label: "Browse", closed: true }, actions: ["click"] }
          ]
        }),
        dispatch: (req) => {
          dispatched.push(req.targetRef ?? "");
          return { ok: true };
        }
      });
      expect(res.status).toBe("waiting_for_person");
      expect(dispatched).toEqual([]);
    }

    const riskEnv = buildDisclosureTestEnv();
    const riskKb = buildNavKb(riskEnv, [
      {
        id: "l2.fact.risk.click-reversible",
        predicate: "action_risk",
        args: [lit("click"), lit("reversible"), lit("Mutates state"), lit(false)],
        layer: "l2_environment",
        evidenceGrade: "observed_fact"
      }
    ]);
    const riskDispatched: string[] = [];
    const riskOutcome = await runSymbolicFluxNode({
      environment: riskEnv,
      kb: riskKb,
      goal: POPULAR_GOAL,
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        nodes: [{ ref: "browse-btn", attributes: { role: "button", kind: "button", label: "Browse", closed: true }, actions: ["click"] }]
      }),
      dispatch: (req) => {
        riskDispatched.push(req.targetRef ?? "");
        return { ok: true };
      }
    });
    expect(riskOutcome.status).toBe("waiting_for_person");
    expect(riskDispatched).toEqual([]);

    // 2. Non-navigation goal without navCategory/targetSection/targetQuery/filterOption/searchQuery does not probe.
    const env = buildDisclosureTestEnv();
    const kb = buildNavKb(env);
    const nonNavDispatched: string[] = [];
    const nonNavOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: {
        id: "plain-goal",
        kind: "achieve_facts",
        facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("view_state"), lit("popular")))]
      },
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        nodes: [{ ref: "browse-btn", attributes: { role: "button", kind: "button", label: "Browse", closed: true }, actions: ["click"] }]
      }),
      dispatch: (req) => {
        nonNavDispatched.push(req.targetRef ?? "");
        return { ok: true };
      }
    });
    expect(nonNavOutcome.status).toBe("waiting_for_person");
    expect(nonNavDispatched).toEqual([]);

    // 3. Deduplicates per node+view when a disclosure toggle fails or leaves the view unchanged.
    const retryDispatched: string[] = [];
    const retryOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: POPULAR_GOAL,
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        nodes: [{ ref: "browse-btn", attributes: { role: "button", kind: "button", label: "Browse", closed: true }, actions: ["click"] }]
      }),
      dispatch: (req) => {
        retryDispatched.push(req.targetRef ?? "");
        return { ok: false, error: "Menu did not respond." };
      }
    });
    expect(retryOutcome.status).toBe("waiting_for_person");
    expect(retryDispatched).toEqual(["browse-btn"]);

    // 4. Already-expanded toggle (expanded: true) is skipped.
    const expandedDispatched: string[] = [];
    const expandedOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: POPULAR_GOAL,
      options: { teacherOnGap: "off" },
      getView: () => ({
        settled: true,
        nodes: [{ ref: "browse-btn", attributes: { role: "button", kind: "button", label: "Browse", expanded: true }, actions: ["click"] }]
      }),
      dispatch: (req) => {
        expandedDispatched.push(req.targetRef ?? "");
        return { ok: true };
      }
    });
    expect(expandedOutcome.status).toBe("waiting_for_person");
    expect(expandedDispatched).toEqual([]);
  });
});
