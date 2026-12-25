import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { inspectorItemDetailSchema } from "@fluxiq/contracts/connections";
import { openConnectionsModelDbSource } from "../index.ts";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = resolve(THIS_DIR, "../../../../../../../.fluxiq/models/global-model.fxkm");

describe("openConnectionsModelDbSource typed ID details", () => {
  it("resolves concept:<name>, l1:f:<seq>, l1:l:<seq>, and l1:r:<seq> from .fluxiq/models/global-model.fxkm", async () => {
    if (!existsSync(GLOBAL_FXKM_PATH)) {
      console.info("model-db-source test skipped: .fluxiq/models/global-model.fxkm not present");
      return;
    }

    const source = await openConnectionsModelDbSource(GLOBAL_FXKM_PATH);
    expect(source).toBeDefined();

    const stats = await source!.getStats();
    expect(stats.totalFacts).toBeGreaterThanOrEqual(204_510);
    expect(stats.totalLexicon).toBeGreaterThanOrEqual(112_867);
    expect(stats.totalRules).toBeGreaterThanOrEqual(85);

    const conceptDetail = await source!.getItemDetail("concept:product", 120);
    expect(conceptDetail).toBeDefined();
    expect(() => inspectorItemDetailSchema.parse(conceptDetail!.detail)).not.toThrow();
    expect(conceptDetail!.detail.node.id).toBe("concept:product");
    expect(conceptDetail!.detail.node.kind).toBe("concept");
    expect(conceptDetail!.detail.payload.kind).toBe("concept");
    expect(conceptDetail!.relatedNodes.length).toBeGreaterThan(0);

    const factDetail = await source!.getItemDetail("l1:f:0", 120);
    expect(factDetail).toBeDefined();
    expect(() => inspectorItemDetailSchema.parse(factDetail!.detail)).not.toThrow();
    expect(factDetail!.detail.node.id).toBe("l1:f:0");
    expect(factDetail!.detail.node.kind).toBe("fact");
    expect(factDetail!.detail.payload.kind).toBe("fact");
    if (factDetail!.detail.payload.kind === "fact") {
      expect(factDetail!.detail.payload.fact.source).toBeTruthy();
      expect(factDetail!.detail.payload.fact.license).toBeTruthy();
    }
    expect(factDetail!.detail.incomingEdges.length + factDetail!.detail.outgoingEdges.length).toBeGreaterThan(0);
    expect(factDetail!.relatedNodes.length).toBeGreaterThan(0);

    const lexDetail = await source!.getItemDetail("l1:l:0", 120);
    expect(lexDetail).toBeDefined();
    expect(() => inspectorItemDetailSchema.parse(lexDetail!.detail)).not.toThrow();
    expect(lexDetail!.detail.node.id).toBe("l1:l:0");
    expect(lexDetail!.detail.node.kind).toBe("lexicon");
    expect(lexDetail!.detail.payload.kind).toBe("lexicon");
    if (lexDetail!.detail.payload.kind === "lexicon") {
      expect(lexDetail!.detail.payload.entry.source).toBeTruthy();
      expect(lexDetail!.detail.payload.entry.license).toBeTruthy();
    }
    expect(lexDetail!.detail.outgoingEdges.some((edge) => edge.kind === "grounds_concept")).toBe(true);
    expect(lexDetail!.relatedNodes.length).toBeGreaterThan(0);

    const ruleDetail = await source!.getItemDetail("l1:r:0", 120);
    expect(ruleDetail).toBeDefined();
    expect(() => inspectorItemDetailSchema.parse(ruleDetail!.detail)).not.toThrow();
    expect(ruleDetail!.detail.node.id).toBe("l1:r:0");
    expect(ruleDetail!.detail.payload.kind).toMatch(/^(fact|transition|method)_rule$/u);
    expect(ruleDetail!.detail.provenance).toBeDefined();
    expect(ruleDetail!.detail.provenance!.supportCount).toBeGreaterThanOrEqual(1);

    expect(await source!.getItemDetail("l1:f:99999999", 120)).toBeUndefined();
    expect(await source!.getItemDetail("does-not-exist", 120)).toBeUndefined();
  });
});
