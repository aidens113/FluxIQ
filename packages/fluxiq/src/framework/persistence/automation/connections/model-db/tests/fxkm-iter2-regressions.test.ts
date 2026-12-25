import { existsSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgePack,
  type KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentNode,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { ingestEnvironmentView } from "../../../../../../runtime/connections/index.ts";
import {
  createFxkmRuntimeSession,
  openLayeredModelDatabase,
  writeKnowledgePackToModelDb
} from "../index.ts";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = resolve(
  THIS_DIR,
  "../../../../../../../../../.fluxiq/models/global-model.fxkm"
);
const ENV_WEB_FXKM_PATH = "D:/FluxIQWebExtension-Connections-Experimental/.fluxiq/models/env-web.fxkm";
const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fluxiq-fxkm-iter2-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(
  factAtom: FactAtom,
  expectedTruth?: "true" | "false" | "unknown"
): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function buildTestPack(input: Omit<KnowledgePackDigestInput, "schemaVersion" | "version" | "name">): KnowledgePack {
  const base: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    version: "1.0.0",
    name: input.id,
    ...input
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}

describe("FXKM Iter 2 P0 regressions (scale, duplicate idFrom parity, layered getStats)", () => {
  it("mints identical collision nodeIds and resolves client refs for duplicate idFrom nodes", async () => {
    const dir = await createTempDir();
    const l1Path = join(dir, "l1.fxkm");
    const l2Path = join(dir, "l2.fxkm");

    const l1Pack = buildTestPack({
      id: "iter2.l1",
      layer: "l1_global",
      facts: [],
      lexicon: [],
      rules: []
    });
    const l2Pack = buildTestPack({
      id: "iter2.l2",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "l2.read.second-list",
          name: "Read list",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: {
            supportCount: 5,
            distinctContextCount: 2,
            logicalCounterexampleCount: 0,
            environmentFaultCount: 0,
            specificity: 2,
            recencyMs: 1_000,
            linguisticMatchStrength: 1,
            supportIds: ["s1"],
            logicalCounterexampleIds: []
          },
          when: [
            whenClause(atom("node_attr", v("target", "nodeId"), lit("role"), lit("list"))),
            whenClause(atom("node_attr", v("target", "nodeId"), lit("slotTag"), lit("pick-me"))),
            whenClause(atom("offers_action", v("target", "nodeId"), lit("inspect")))
          ],
          do: { action: "inspect", target: v("target", "nodeId") },
          expect: [],
          safety: "read_only",
          enabled: true
        }
      ]
    });

    await Promise.all([
      writeKnowledgePackToModelDb({ filePath: l1Path, pack: l1Pack }),
      writeKnowledgePackToModelDb({ filePath: l2Path, pack: l2Pack })
    ]);

    const env = defineEnvironment({
      id: "iter2-dup-env",
      title: "Dup ID Env",
      runtime: "iter2-dup",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" },
        slotTag: { weight: 0, compare: "exact" },
        secretToken: { weight: 0, compare: "exact" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        inspect: {
          description: "Inspect a node",
          params: z.object({ target: environmentNodeId() }),
          returns: "data"
        }
      },
      guidance: { instructions: "Inspect the matching list." }
    });

    const dupNodes: EnvironmentNode[] = [
      { ref: "ref-dup-0", attributes: { role: "list", label: "Items", slotTag: "first" }, actions: ["inspect"] },
      { ref: "ref-dup-1", attributes: { role: "list", label: "Items", slotTag: "pick-me" }, actions: ["inspect"] },
      { ref: "ref-dup-2", attributes: { role: "list", label: "Items", slotTag: "third" }, actions: ["inspect"] },
      { ref: "ref-dup-3", attributes: { role: "list", label: "Items", slotTag: "fourth" }, actions: ["inspect"] },
      {
        ref: "ref-secret-0",
        secret: ["secretToken"],
        attributes: { role: "list", label: "Items", slotTag: "secret", secretToken: "shh" },
        actions: ["inspect"]
      },
      {
        ref: "ref-delim-0",
        attributes: { role: "item", label: "a\u0001b" },
        actions: ["inspect"]
      },
      {
        ref: "ref-delim-1",
        attributes: { role: "item", label: "a\u0001b" },
        actions: ["inspect"]
      }
    ];
    const view: EnvironmentView = { settled: true, nodes: dupNodes };

    const wm = ingestEnvironmentView({
      environment: env,
      view,
      lexicon: [],
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const wmNodes = [...wm.nodes.values()];
    const tsNodeIdByRef = new Map<string, string>();
    for (const node of dupNodes) {
      const match = wmNodes.find(
        (wmNode) =>
          wmNode.attributes.slotTag === node.attributes.slotTag &&
          (node.attributes.slotTag !== undefined || wmNode.attributes.label === node.attributes.label)
      );
      if (match !== undefined && node.attributes.slotTag !== undefined) {
        tsNodeIdByRef.set(node.ref, match.nodeId);
      }
    }
    const tsTargetForDup1 = tsNodeIdByRef.get("ref-dup-1");
    expect(tsTargetForDup1).toBeDefined();

    const store = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path] });
    const goal: GoalSpec = {
      id: "g-dup",
      kind: "achieve_facts",
      facts: [whenClause(atom("done", lit(true)))]
    };
    const sess = createFxkmRuntimeSession({ store, environment: env, goal });
    try {
      // Step 0 warms baseNodeIdCache; step 1 exercises cached fast path + collision path.
      for (let step = 0; step < 2; step += 1) {
        const dec = sess.decideStep(view, { fullReset: true, stepIndex: step, observedAtMs: 1_000 + step });
        expect(dec.status).toBe("act");
        expect(dec.action?.targetNodeId).toBe(tsTargetForDup1);
        expect(sess.resolveClientRef(dec.action!.targetNodeId!)).toBe("ref-dup-1");

        // Every duplicate node ID emitted by TS WorkingMemory must resolve back to the exact same ref in Rust session.
        for (const [ref, nodeId] of tsNodeIdByRef) {
          expect(sess.resolveClientRef(nodeId)).toBe(ref);
        }
        const delimIds = wmNodes
          .filter((n) => n.attributes.label === "a\u0001b")
          .map((n) => n.nodeId);
        expect(delimIds.length).toBe(2);
        const resolvedDelimRefs = delimIds.map((id) => sess.resolveClientRef(id));
        expect(resolvedDelimRefs).toEqual(["ref-delim-0", "ref-delim-1"]);
      }
    } finally {
      sess.close();
      await store.close();
    }
  });

  it("reports accurate non-zero counts and file sizes for L1, L2, and L2.5 in getStats()", async () => {
    const dir = await createTempDir();
    const l1Path = join(dir, "global.fxkm");
    const l2Path = join(dir, "env-sample.fxkm");
    const wsPath = join(dir, "ws-sample.fxkm");

    const l1Pack = buildTestPack({
      id: "stats.l1",
      layer: "l1_global",
      facts: [
        { id: "f1", predicate: "is_a", args: [lit("item"), lit("entity")], layer: "l1_global", evidenceGrade: "observed_fact" },
        { id: "f2", predicate: "is_a", args: [lit("list"), lit("item")], layer: "l1_global", evidenceGrade: "observed_fact" }
      ],
      lexicon: [
        { id: "x1", concept: "item", surfaceForms: ["item"], polarity: "neutral", layer: "l1_global", evidenceGrade: "observed_fact" }
      ],
      rules: []
    });
    const l2Pack = buildTestPack({
      id: "stats.l2",
      layer: "l2_environment",
      facts: [
        { id: "f3", predicate: "used_for", args: [lit("panel"), lit("display")], layer: "l2_environment", evidenceGrade: "validated" },
        { id: "f4", predicate: "used_for", args: [lit("button"), lit("action")], layer: "l2_environment", evidenceGrade: "validated" },
        { id: "f5", predicate: "used_for", args: [lit("field"), lit("input")], layer: "l2_environment", evidenceGrade: "validated" }
      ],
      lexicon: [
        { id: "x2", concept: "panel", surfaceForms: ["panel"], polarity: "neutral", layer: "l2_environment", evidenceGrade: "validated" },
        { id: "x3", concept: "button", surfaceForms: ["button"], polarity: "neutral", layer: "l2_environment", evidenceGrade: "validated" }
      ],
      rules: [
        {
          kind: "fact",
          id: "r1",
          stratum: 1,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: {
            supportCount: 1,
            distinctContextCount: 1,
            logicalCounterexampleCount: 0,
            environmentFaultCount: 0,
            specificity: 1,
            recencyMs: 1,
            linguisticMatchStrength: 1,
            supportIds: [],
            logicalCounterexampleIds: []
          },
          when: [whenClause(atom("used_for", v("x"), lit("display")))],
          assert: atom("display_node", v("x"))
        }
      ]
    });
    const wsPack = buildTestPack({
      id: "stats.ws",
      layer: "l2_5_workspace",
      facts: [
        { id: "f6", predicate: "used_for", args: [lit("badge"), lit("status")], layer: "l2_5_workspace", evidenceGrade: "promoted" }
      ],
      lexicon: [
        { id: "x4", concept: "badge", surfaceForms: ["badge"], polarity: "neutral", layer: "l2_5_workspace", evidenceGrade: "promoted" }
      ],
      rules: []
    });

    await Promise.all([
      writeKnowledgePackToModelDb({ filePath: l1Path, pack: l1Pack }),
      writeKnowledgePackToModelDb({ filePath: l2Path, pack: l2Pack }),
      writeKnowledgePackToModelDb({ filePath: wsPath, pack: wsPack })
    ]);

    const layered = await openLayeredModelDatabase({
      globalPath: l1Path,
      envPaths: [l2Path],
      workspacePath: wsPath
    });
    try {
      const stats = await layered.getStats();
      const l1Meta = stats.layers.find((m) => m.layer === "l1_global");
      const l2Meta = stats.layers.find((m) => m.layer === "l2_environment");
      const wsMeta = stats.layers.find((m) => m.layer === "l2_5_workspace");

      expect(l1Meta?.factCount).toBe(2);
      expect(l1Meta?.lexiconCount).toBe(1);
      expect(l1Meta?.ruleCount).toBe(0);
      expect(l1Meta?.symbolCount).toBeGreaterThan(0);
      expect(l1Meta?.fileSizeBytes).toBe(statSync(l1Path).size);

      expect(l2Meta?.factCount).toBe(3);
      expect(l2Meta?.lexiconCount).toBe(2);
      expect(l2Meta?.ruleCount).toBe(1);
      expect(l2Meta?.symbolCount).toBeGreaterThan(0);
      expect(l2Meta?.fileSizeBytes).toBe(statSync(l2Path).size);

      expect(wsMeta?.factCount).toBe(1);
      expect(wsMeta?.lexiconCount).toBe(1);
      expect(wsMeta?.ruleCount).toBe(0);
      expect(wsMeta?.symbolCount).toBeGreaterThan(0);
      expect(wsMeta?.fileSizeBytes).toBe(statSync(wsPath).size);

      expect(stats.totalFacts).toBe(6);
      expect(stats.totalLexicon).toBe(4);
      expect(stats.totalRules).toBe(1);
      expect(stats.totalFileSizeBytes).toBe(
        statSync(l1Path).size + statSync(l2Path).size + statSync(wsPath).size
      );
    } finally {
      await layered.close();
    }
  });

  it("decides a 5,500-node tree in sub-15ms (using real L1+env-web packs when present)", async () => {
    const useRealPacks = existsSync(GLOBAL_FXKM_PATH) && existsSync(ENV_WEB_FXKM_PATH);
    let tempDir: string | undefined;
    let globalPath = GLOBAL_FXKM_PATH;
    let envPath = ENV_WEB_FXKM_PATH;

    if (!useRealPacks) {
      tempDir = await createTempDir();
      globalPath = join(tempDir, "synth-l1.fxkm");
      envPath = join(tempDir, "synth-l2.fxkm");
      await Promise.all([
        writeKnowledgePackToModelDb({
          filePath: globalPath,
          pack: buildTestPack({ id: "synth.l1", layer: "l1_global", facts: [], lexicon: [], rules: [] })
        }),
        writeKnowledgePackToModelDb({
          filePath: envPath,
          pack: buildTestPack({
            id: "synth.l2",
            layer: "l2_environment",
            facts: [],
            lexicon: [],
            rules: [
              {
                kind: "transition",
                id: "synth.read-list",
                name: "Read list",
                layer: "l2_environment",
                evidenceGrade: "validated",
                provenance: {
                  supportCount: 5,
                  distinctContextCount: 2,
                  logicalCounterexampleCount: 0,
                  environmentFaultCount: 0,
                  specificity: 2,
                  recencyMs: 1_000,
                  linguisticMatchStrength: 1,
                  supportIds: [],
                  logicalCounterexampleIds: []
                },
                when: [
                  whenClause(atom("active_goal_kind", lit("extract_data"))),
                  whenClause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
                ],
                do: { action: "read_list", target: v("list", "nodeId") },
                expect: [],
                safety: "read_only",
                enabled: true
              }
            ]
          })
        })
      ]);
    }

    const env = defineEnvironment({
      id: "scale-env",
      title: "Scale Test Env",
      runtime: "scale-test",
      attributes: {
        role: { weight: 3, compare: "exact" },
        kind: { weight: 2, compare: "exact" },
        label: { weight: 4, compare: "text" },
        text: { weight: 2, compare: "text" },
        tag: { weight: 1, compare: "exact" }
      },
      identity: { idFrom: ["role", "label", "tag"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        click: { description: "Click", params: z.object({ target: environmentNodeId() }), returns: "view" },
        type: { description: "Type", params: z.object({ target: environmentNodeId(), text: z.string() }), returns: "view" },
        read_list: { description: "Read list", params: z.object({ target: environmentNodeId() }), returns: "data" },
        read: { description: "Read", params: z.object({}), returns: "data", offeredOn: "shown" }
      },
      guidance: { instructions: "Extract records." }
    });

    const nodeCount = 5_500;
    const flatChildren: EnvironmentNode[] = [];
    for (let i = 0; i < nodeCount - 1; i += 1) {
      const isList = i === 10 || i === 50;
      const isBtn = i % 11 === 0;
      const isField = i % 17 === 0;
      flatChildren.push({
        ref: `r-${String(i)}`,
        attributes: {
          role: isList ? "list" : isBtn ? "button" : isField ? "textbox" : "link",
          kind: isList ? "list" : isBtn ? "button" : isField ? "field" : "link",
          label: isList
            ? `Records table ${String(i)}`
            : isBtn
              ? `Submit action ${String(i)}`
              : `Entry item ${String(i)} $19.99 in stock`,
          text: `Row detail ${String(i)} with 42 points and 5 comments`,
          tag: isList ? "table" : isBtn ? "button" : isField ? "input" : "a"
        },
        actions: isList ? ["read_list"] : isField ? ["type", "click"] : ["click"]
      });
    }
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "root-0",
          attributes: { role: "container", kind: "section", label: "Root", text: "Root", tag: "main" },
          children: flatChildren
        }
      ]
    };

    const layered = await openLayeredModelDatabase({
      globalPath,
      envPaths: [envPath]
    });
    const goal: GoalSpec = {
      id: "scale-extract",
      kind: "extract_data",
      fields: ["title", "points", "comments"]
    };
    const sess = createFxkmRuntimeSession({
      store: layered,
      environment: env,
      goal,
      enableSpeculative: false
    });

    try {
      const t0 = performance.now();
      const first = sess.decideStep(view, { fullReset: true, observedAtMs: 1_000 });
      const coldWallMs = performance.now() - t0;

      const t1 = performance.now();
      const warm = sess.decideStep(
        {
          ...view,
          nodes: [
            {
              ...view.nodes[0]!,
              children: flatChildren.map((n, idx) =>
                idx === 1 ? { ...n, attributes: { ...n.attributes, label: "Updated row 1" } } : n
              )
            }
          ]
        },
        { observedAtMs: 1_100 }
      );
      const warmIncWallMs = performance.now() - t1;

      const stats = await layered.getStats();
      console.info(
        JSON.stringify({
          bench: "iter2-5500-nodes",
          useRealPacks,
          l2Meta: stats.layers.find((m) => m.layer === "l2_environment"),
          coldWallMs: Number(coldWallMs.toFixed(2)),
          coldRustDecisionUs: first.decisionUs,
          warmIncWallMs: Number(warmIncWallMs.toFixed(2)),
          warmRustDecisionUs: warm.decisionUs,
          status: first.status,
          rule: first.action?.ruleId
        })
      );

      if (useRealPacks) {
        const l2Meta = stats.layers.find((m) => m.layer === "l2_environment");
        expect(l2Meta?.fileSizeBytes).toBe(statSync(ENV_WEB_FXKM_PATH).size);
        expect(l2Meta?.ruleCount).toBeGreaterThan(0);
        expect(first.action?.ruleId).toBe("web.trans.read-list-extract");
        expect(warm.action?.ruleId).toBe("web.trans.read-list-extract");
        expect(warm.runnerUps.length).toBeLessThan(1000);
      }

      expect(first.status).toBe("act");
      expect(warm.status).toBe("act");
      expect(warm.decisionUs / 1000).toBeLessThan(15);
    } finally {
      sess.close();
      await layered.close();
    }
  });
});
