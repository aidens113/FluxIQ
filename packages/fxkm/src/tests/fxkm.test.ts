import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createFxkmBuilder, openFxkmLayeredStore } from "../index.ts";

test("FXKM native round-trip: build -> mmap open -> planner -> search -> landmarks -> L2.5 WAL/tombstone/compact", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxkm-node-test-"));
  const l1Path = join(dir, "l1.fxkm");
  const wsDir = join(dir, "ws");

  try {
    const builder = createFxkmBuilder({
      layer: "l1_global",
      withTrigram: true,
      withProvenance: true,
      scratchDir: dir
    });

    builder.pushFact({
      predicate: "is_a",
      arg0: "action_trigger",
      arg1: "control_node",
      evidenceGrade: "validated",
      truth: "true",
      source: "node_test",
      license: "Apache-2.0"
    });
    builder.pushFact({
      predicate: "is_a",
      arg0: "control_node",
      arg1: "entity",
      evidenceGrade: "validated",
      truth: "true",
      source: "node_test",
      license: "Apache-2.0"
    });
    builder.pushFact({
      predicate: "is_a",
      arg0: "action_trigger",
      arg1: "interactive_item",
      evidenceGrade: "corroborated",
      truth: "true",
      source: "node_test",
      license: "Apache-2.0"
    });
    builder.pushFact({
      predicate: "is_a",
      arg0: "loop_a",
      arg1: "loop_b",
      evidenceGrade: "hypothesis",
      source: "cycle_test",
      license: "CC0-1.0"
    });
    builder.pushFact({
      predicate: "is_a",
      arg0: "loop_b",
      arg1: "loop_a",
      evidenceGrade: "hypothesis",
      source: "cycle_test",
      license: "CC0-1.0"
    });
    builder.pushFact({
      predicate: "used_for",
      arg0: "action_trigger",
      arg1: "submitting_data",
      evidenceGrade: "validated",
      source: "node_test",
      license: "Apache-2.0"
    });
    builder.pushLexicon({
      concept: "action_trigger",
      surfaceForms: ["confirm action", "apply"],
      polarity: "positive",
      partOfSpeech: "verb",
      evidenceGrade: "observed_fact",
      matchWeight: 0.95,
      source: "node_lex",
      license: "CC0-1.0"
    });
    builder.pushRule({
      ruleId: "rule_apply",
      name: "Apply rule",
      kind: "transition",
      evidenceGrade: "promoted",
      enabled: true,
      goalPreds: ["applied"],
      whenPreds: ["is_a"],
      actions: ["trigger"],
      concepts: ["action_trigger"],
      bodyJson: JSON.stringify({ kind: "transition", id: "rule_apply" }),
      source: "node_rules",
      license: "Apache-2.0"
    });

    const built = builder.finish(l1Path);
    assert.equal(built.factCount, 6);
    assert.equal(built.lexCount, 1);
    assert.equal(built.ruleCount, 1);
    assert.equal(built.taxonomyNontrivialSccs, 1);
    assert.equal(built.taxonomyLargestSccSize, 2);

    const store = openFxkmLayeredStore({ l1Path, workspaceDir: wsDir });

    // Hot-path planner APIs
    assert.ok(store.resolveSymbol("action_trigger") !== null);
    assert.equal(store.isSubtypeOf("action_trigger", "entity"), true);
    assert.equal(store.isSubtypeOf("loop_a", "loop_b"), true);
    assert.equal(store.isSubtypeOf("loop_b", "loop_a"), true);
    assert.equal(store.isSubtypeOf("entity", "action_trigger"), false);

    const batch = store.isSubtypeBatch([
      "action_trigger", "entity",
      "entity", "action_trigger",
      "loop_a", "loop_b"
    ]);
    assert.deepEqual(batch, [true, false, true]);

    const facts = store.lookupFacts("used_for", "action_trigger");
    assert.equal(facts.length, 1);
    assert.equal(facts[0].id, "l1:f:5");
    assert.equal(facts[0].arg1, "submitting_data");

    const lexMap = store.lookupLexiconByTokens(["confirm", "missing"]);
    assert.equal(lexMap.confirm.length, 1);
    assert.equal(lexMap.confirm[0].concept, "action_trigger");
    assert.equal(lexMap.missing.length, 0);

    const rules = store.lookupRulesByTriggers(["applied"], [], [], []);
    assert.equal(rules.length, 1);
    assert.equal(rules[0].ruleId, "rule_apply");

    // Inspector APIs (sync + async)
    const exact = store.search("action_trigger");
    assert.equal(exact.hits[0].label, "action_trigger");
    assert.equal(exact.mode, "exact");
    assert.equal(exact.totalCountEstimate, 1);
    const trigram = await store.searchAsync("*ing*");
    assert.ok(trigram.hits.some((h) => h.label === "submitting_data"));

    const landmarks = store.getLandmarks();
    assert.ok(landmarks.nodes.length > 0);
    assert.equal(landmarks.ruleCount, 1);

    const hood = store.getNeighborhood("action_trigger", 2);
    assert.ok(hood.nodes.length >= 3);

    const detail = store.getItemDetail("l1:f:0");
    assert.ok(detail !== null);
    assert.equal(detail.source, "node_test");
    assert.equal(detail.license, "Apache-2.0");

    // L2.5 upsert override + tombstone + compaction + reopen
    const up = store.upsertFact({
      predicate: "used_for",
      arg0: "action_trigger",
      arg1: "submitting_data",
      evidenceGrade: "observed_fact",
      truth: "false",
      source: "ws_override",
      license: "Apache-2.0"
    });
    assert.match(up.id, /^l2_5:f:\d+$/);
    const overridden = store.lookupFacts("used_for", "action_trigger");
    assert.equal(overridden.length, 1);
    assert.equal(overridden[0].layer, "l2_5_workspace");
    assert.equal(overridden[0].truth, "false");

    store.tombstoneFact("is_a", "action_trigger", "interactive_item");
    assert.equal(store.isSubtypeOf("action_trigger", "interactive_item"), false);
    assert.equal(store.isSubtypeOf("action_trigger", "entity"), true);

    const compactedPath = store.compactL25();
    assert.ok(existsSync(compactedPath));
    const stats = store.getStats();
    assert.equal(stats.l25BaseFacts, 1);
    assert.equal(stats.l25Tombstones, 1);
    store.close();

    // Reopen verifies compacted base + preserved L1 tombstone
    const reopened = openFxkmLayeredStore({ l1Path, workspaceDir: wsDir });
    const after = reopened.lookupFacts("used_for", "action_trigger");
    assert.equal(after.length, 1);
    assert.equal(after[0].truth, "false");
    assert.equal(reopened.isSubtypeOf("action_trigger", "interactive_item"), false);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
