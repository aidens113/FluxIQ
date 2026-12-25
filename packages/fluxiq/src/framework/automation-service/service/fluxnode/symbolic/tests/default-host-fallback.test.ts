import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { createFxkmBuilder, openFxkmLayeredStore } from "@fluxiq/fxkm";
import {
  compileKnowledgeBase,
  ingestEnvironmentView,
  runStratifiedInference
} from "../../../../../../runtime/connections/index.ts";
import {
  buildFieldAliasKb,
  buildTriggeredFallbackKb,
  type FallbackKbCache
} from "../default-host-fallback.ts";

const FIELD_ALIAS_TOTAL = 90;
const ACTION_POLICY_TOTAL = 72;

const TEST_ENV = defineEnvironment({
  id: "fallback-limit-test-env",
  title: "Fallback Limit Test Environment",
  runtime: "fallback-limit-test-env",
  attributes: {
    label: { weight: 4 }
  },
  identity: {
    idFrom: ["label"]
  },
  actions: {
    activate: {
      description: "Activate a control.",
      params: z.object({ target: environmentNodeId() })
    }
  },
  guidance: {
    instructions: "Operate controls in the test environment."
  }
});

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function openPopulatedFxkmStore() {
  const dir = await mkdtemp(path.join(tmpdir(), "fxkm-fallback-limit-"));
  const l1Path = path.join(dir, "l1.fxkm");
  const builder = createFxkmBuilder({ layer: "l1_global" });

  for (let i = 0; i < FIELD_ALIAS_TOTAL; i += 1) {
    const suffix = String(i).padStart(3, "0");
    const aliasName =
      i === 80
        ? "repo"
        : i === 81
          ? "launch_date"
          : i === 82
            ? "voters"
            : `alias_field_${suffix}`;
    const canonicalName =
      i === 80
        ? "title"
        : i === 81
          ? "date"
          : i === 82
            ? "count"
            : `canonical_field_${suffix}`;
    builder.pushFact({
      predicate: "field_alias",
      arg0: aliasName,
      arg1: canonicalName,
      layer: "l1_global",
      evidenceGrade: "validated"
    });
  }

  for (let i = 0; i < ACTION_POLICY_TOTAL; i += 1) {
    const suffix = String(i).padStart(3, "0");
    builder.pushFact({
      predicate: "action_alias",
      arg0: "activate",
      arg1: `canonical_action_${suffix}`,
      layer: "l1_global",
      evidenceGrade: "validated"
    });
    builder.pushFact({
      predicate: "action_risk",
      arg0: "activate",
      arg1: `risk_level_${suffix}`,
      layer: "l1_global",
      evidenceGrade: "validated"
    });
  }

  builder.finish(l1Path);
  const store = openFxkmLayeredStore({ l1Path });
  cleanups.push(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return store;
}

function litString(factArg: { readonly kind: string; readonly value?: unknown } | undefined): string | undefined {
  return factArg?.kind === "literal" && typeof factArg.value === "string" ? factArg.value : undefined;
}

describe("default-host-fallback FXKM lookup limits", () => {
  it("loads all >64 field_alias facts in buildFieldAliasKb without truncation", async () => {
    const store = await openPopulatedFxkmStore();
    const kb = buildFieldAliasKb(store, TEST_ENV);
    const aliases = kb.factsByPredicate.get("field_alias") ?? [];

    expect(aliases.length).toBe(FIELD_ALIAS_TOTAL);
    const byAlias = new Map<string, string>();
    for (const fact of aliases) {
      const from = litString(fact.args[0]);
      const to = litString(fact.args[1]);
      if (from !== undefined && to !== undefined) {
        byAlias.set(from, to);
      }
    }
    expect(byAlias.get("repo")).toBe("title");
    expect(byAlias.get("launch_date")).toBe("date");
    expect(byAlias.get("voters")).toBe("count");
    expect(byAlias.get("alias_field_000")).toBe("canonical_field_000");
    expect(byAlias.get("alias_field_089")).toBe("canonical_field_089");
  });

  it("loads all >64 field_alias, action_alias, and action_risk facts in buildTriggeredFallbackKb", async () => {
    const store = await openPopulatedFxkmStore();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "n1",
          attributes: { label: "Sample item" },
          actions: ["activate"]
        }
      ]
    };
    const workingMemory = ingestEnvironmentView({
      environment: TEST_ENV,
      view
    });
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["repo", "launch_date", "voters"]
    };
    const emptyKb = compileKnowledgeBase([], TEST_ENV);
    const emptyInference = runStratifiedInference({ kb: emptyKb, workingMemory });
    const cache: FallbackKbCache = {};
    const kb = buildTriggeredFallbackKb(
      store,
      TEST_ENV,
      goal,
      {
        kb: emptyKb,
        inferenceState: emptyInference,
        environment: TEST_ENV,
        workingMemory,
        goal
      },
      undefined,
      cache
    );

    const fieldAliases = kb.factsByPredicate.get("field_alias") ?? [];
    const actionAliases = kb.factsByPredicate.get("action_alias") ?? [];
    const actionRisks = kb.factsByPredicate.get("action_risk") ?? [];

    expect(fieldAliases.length).toBe(FIELD_ALIAS_TOTAL);
    expect(actionAliases.length).toBe(ACTION_POLICY_TOTAL);
    expect(actionRisks.length).toBe(ACTION_POLICY_TOTAL);

    const fieldAliasKeys = new Set(fieldAliases.map((fact) => litString(fact.args[0])));
    expect(fieldAliasKeys.has("repo")).toBe(true);
    expect(fieldAliasKeys.has("launch_date")).toBe(true);
    expect(fieldAliasKeys.has("voters")).toBe(true);
    expect(fieldAliasKeys.has("alias_field_089")).toBe(true);
  });
});
