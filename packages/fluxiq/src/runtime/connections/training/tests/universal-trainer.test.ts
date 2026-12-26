import type { ConnectionRule } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { decodeKnowledgePackBinary, encodeKnowledgePackBinary } from "../../binary-codec/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  trainEnvironmentL2Model,
  type EnvironmentTrainingAdapter,
  type EnvironmentTrainingEpisode
} from "../index.ts";

function buildTerminalTuiEnvironment(): Environment {
  return defineEnvironment({
    id: "terminal-tui",
    title: "Terminal TUI Workspace",
    runtime: "terminal-pty",
    attributes: {
      kind: { weight: 1, showToModel: true },
      label: { weight: 1, showToModel: true },
      value: { weight: 0, showToModel: true, state: true },
      disabled: { weight: 0, showToModel: true, state: true },
      expanded: { weight: 0, showToModel: true, state: true },
      hidden_meta: { weight: 0, showToModel: false },
      secret_token: { weight: 0, showToModel: true }
    },
    identity: {
      idFrom: ["kind", "label"]
    },
    actions: {
      send_key: {
        description: "Send activation command to focused widget.",
        params: z.object({ target: environmentNodeId() })
      },
      write_input: {
        description: "Write text into command prompt.",
        params: z.object({ target: environmentNodeId(), text: z.string() })
      },
      purge_log: {
        description: "Purge terminal history permanently.",
        params: z.object({ target: environmentNodeId() }),
        lasting: "delete"
      },
      read_buffer: {
        description: "Read visible lines from buffer region.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data"
      }
    },
    guidance: {
      instructions: "Operate terminal panels, menus, prompts, and buffers."
    }
  });
}

function buildTerminalEpisodes(): readonly EnvironmentTrainingEpisode[] {
  return [
    {
      episodeId: "ep_1",
      contextKey: "session_alpha",
      steps: [
        {
          stepId: "ep1_s1",
          beforeView: {
            settled: true,
            context: { screen: "menu" },
            nodes: [
              { ref: "run-btn", attributes: { kind: "menu_item", label: "Run Check" }, actions: ["send_key"] }
            ]
          },
          action: "send_key",
          targetRef: "run-btn",
          afterView: {
            settled: true,
            context: { screen: "output" },
            nodes: [
              { ref: "out-buf", attributes: { kind: "buffer", label: "Output" }, actions: ["read_buffer"] }
            ]
          }
        },
        {
          stepId: "ep1_s2",
          beforeView: {
            settled: true,
            context: { screen: "output" },
            nodes: [
              { ref: "purge-btn", attributes: { kind: "danger_item", label: "Purge" }, actions: ["purge_log"] }
            ]
          },
          action: "purge_log",
          targetRef: "purge-btn",
          afterView: {
            settled: true,
            context: { screen: "output" },
            nodes: [
              { ref: "out-buf", attributes: { kind: "buffer", label: "Output" }, actions: ["read_buffer"] }
            ]
          },
          outcome: "transport_error",
          errorKind: "timeout"
        }
      ]
    },
    {
      episodeId: "ep_2",
      contextKey: "session_beta",
      steps: [
        {
          stepId: "ep2_s1",
          beforeView: {
            settled: true,
            context: { screen: "menu" },
            nodes: [
              { ref: "run-btn-2", attributes: { kind: "menu_item", label: "Run Check" }, actions: ["send_key"] }
            ]
          },
          action: "send_key",
          targetRef: "run-btn-2",
          afterView: {
            settled: true,
            context: { screen: "output" },
            nodes: [
              { ref: "out-buf-2", attributes: { kind: "buffer", label: "Output" }, actions: ["read_buffer"] }
            ]
          }
        }
      ]
    }
  ];
}

describe("universal-trainer", () => {
  it("compiles L1.5 + static + trace-mined rules, gates unsafe rules, deduplicates, and round-trips .fxkm binary", () => {
    const env = buildTerminalTuiEnvironment();
    const baseProvenance = {
      supportCount: 1,
      distinctContextCount: 1,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 1,
      recencyMs: 100,
      linguisticMatchStrength: 1,
      supportIds: ["static"],
      logicalCounterexampleIds: []
    };

    const duplicateValidRule: ConnectionRule = {
      kind: "fact",
      id: "l2.terminal_tui.static.menu_dup",
      stratum: 0,
      layer: "l2_environment",
      evidenceGrade: "hypothesis",
      provenance: baseProvenance,
      when: [
        {
          atom: {
            predicate: "node_attr",
            args: [
              { kind: "variable", name: "$node", valueType: "nodeId" },
              { kind: "literal", value: "kind" },
              { kind: "literal", value: "menu_item" }
            ]
          }
        }
      ],
      assert: {
        predicate: "env_archetype",
        args: [
          { kind: "variable", name: "$node", valueType: "nodeId" },
          { kind: "literal", value: "trigger" }
        ]
      }
    };

    const blockedHiddenRule: ConnectionRule = {
      kind: "fact",
      id: "l2.terminal_tui.static.blocked_hidden",
      stratum: 0,
      layer: "l2_environment",
      evidenceGrade: "hypothesis",
      provenance: baseProvenance,
      when: [
        {
          atom: {
            predicate: "node_attr",
            args: [
              { kind: "variable", name: "$node", valueType: "nodeId" },
              { kind: "literal", value: "hidden_meta" },
              { kind: "literal", value: "internal" }
            ]
          }
        }
      ],
      assert: { predicate: "env_flag", args: [{ kind: "variable", name: "$node", valueType: "nodeId" }] }
    };

    const blockedSecretRule: ConnectionRule = {
      kind: "fact",
      id: "l2.terminal_tui.static.blocked_secret",
      stratum: 0,
      layer: "l2_environment",
      evidenceGrade: "hypothesis",
      provenance: baseProvenance,
      when: [
        {
          atom: {
            predicate: "node_attr",
            args: [
              { kind: "variable", name: "$node", valueType: "nodeId" },
              { kind: "literal", value: "secret_token" },
              { kind: "literal", value: "x" }
            ]
          }
        }
      ],
      assert: { predicate: "env_flag", args: [{ kind: "variable", name: "$node", valueType: "nodeId" }] }
    };

    const adapter: EnvironmentTrainingAdapter = {
      environment: env,
      packVersion: "0.2.0",
      license: "Apache-2.0",
      nowMs: 1_000,
      lowering: {
        globalDisabledAttribute: { attribute: "disabled", trueValue: true, falseValue: false },
        archetypes: {
          trigger: { matches: [{ attribute: "kind", values: ["menu_item"] }] },
          text_input: { matches: [{ attribute: "kind", values: ["prompt"] }], valueAttribute: "value" },
          item_collection: { matches: [{ attribute: "kind", values: ["buffer"] }] },
          disclosure: {
            matches: [{ attribute: "kind", values: ["section"] }],
            activeState: { attribute: "expanded", trueValue: true, falseValue: false }
          }
        },
        affordances: {
          invoke: { action: "send_key", expectedContextField: "screen" },
          enter_value: {
            action: "write_input",
            params: { text: { kind: "variable", name: "$cmd", valueType: "string" } },
            submitAction: "send_key",
            expectedContextField: "screen"
          },
          inspect_collection: { action: "read_buffer" },
          expand_collapse: { action: "send_key" }
        }
      },
      staticRules: [duplicateValidRule, blockedHiddenRule, blockedSecretRule],
      lexiconSeeds: [
        {
          id: "l2.tui.lex.run",
          concept: "invoke",
          surfaceForms: ["execute"],
          polarity: "positive",
          partOfSpeech: "verb",
          layer: "l2_environment",
          evidenceGrade: "corroborated"
        }
      ],
      conceptSeeds: ["terminal_command"],
      episodes: buildTerminalEpisodes(),
      thresholds: {
        minSupport: 2,
        minDistinctContexts: 2,
        minConceptSupport: 2,
        minTransitionConfidence: 0.6
      }
    };

    const trained = trainEnvironmentL2Model(adapter);

    expect(trained.environmentId).toBe("terminal-tui");
    expect(trained.layer).toBe("l2_environment");
    expect(trained.stats.faultStepsSkipped).toBe(1);
    expect(trained.stats.positiveStepsUsed).toBe(2);
    expect(trained.stats.minedCandidateCount).toBe(1);
    expect(trained.stats.rejectedRuleCount).toBe(2);
    expect(trained.stats.deduplicatedRuleCount).toBe(1);
    expect(trained.stats.minedLexiconCount).toBe(1);
    expect(trained.observabilityReport.hiddenAttributeCounts).toEqual({ hidden_meta: 1 });
    expect(trained.observabilityReport.secretPatternAttributeCounts).toEqual({ secret_token: 1 });
    expect(trained.concepts).toEqual(["invoke", "terminal_command"]);

    const minedRule = trained.rules.find((rule) => rule.id.includes(".mined.send_key."));
    expect(minedRule?.kind).toBe("transition");
    if (minedRule?.kind === "transition") {
      expect(minedRule.safety).toBe("reversible");
      expect(minedRule.provenance.supportCount).toBe(2);
      expect(minedRule.provenance.distinctContextCount).toBe(2);
      expect(minedRule.expect).toEqual([
        { kind: "context_changed", field: "screen", expectedValue: { kind: "literal", value: "output" } },
        { kind: "node_removed", target: { kind: "variable", name: "$target", valueType: "nodeId" } },
        { kind: "node_added", nodeVar: "$added" }
      ]);
    }

    // Round-trip through FXB1 binary codec and verify statically + compile with Global Model v0.
    const binary = encodeKnowledgePackBinary(trained.pack);
    const decoded = decodeKnowledgePackBinary(binary);
    expect(decoded.digest).toBe(trained.pack.digest);

    const verification = verifyKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, decoded], env, {
      rejectShadowedRules: false
    });
    expect(verification.ok).toBe(true);

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, decoded], env);
    expect(kb.packIds).toContain(trained.packId);
    expect(kb.rulesById.size).toBeGreaterThanOrEqual(trained.rules.length);

    // Determinism: running twice yields the identical SHA-256 digest and byte output.
    const secondRun = trainEnvironmentL2Model(adapter);
    expect(secondRun.pack.digest).toBe(trained.pack.digest);
    expect(encodeKnowledgePackBinary(secondRun.pack)).toEqual(binary);
  });

  it("keeps lasting safety fail-closed for trace-mined transitions over lasting actions", () => {
    const env = buildTerminalTuiEnvironment();
    const view = {
      settled: true,
      context: { screen: "output" },
      nodes: [{ ref: "purge", attributes: { kind: "danger_item", label: "Purge" }, actions: ["purge_log"] }]
    };

    const trained = trainEnvironmentL2Model({
      environment: env,
      traces: [
        { stepId: "t1", contextKey: "c1", beforeView: view, action: "purge_log", targetRef: "purge", afterView: view },
        { stepId: "t2", contextKey: "c2", beforeView: view, action: "purge_log", targetRef: "purge", afterView: view }
      ],
      thresholds: { minSupport: 2, minDistinctContexts: 2 }
    });

    const mined = trained.rules.find((rule) => rule.kind === "transition");
    expect(mined?.kind).toBe("transition");
    if (mined?.kind === "transition") {
      expect(mined.safety).toBe("lasting");
    }
  });
});
