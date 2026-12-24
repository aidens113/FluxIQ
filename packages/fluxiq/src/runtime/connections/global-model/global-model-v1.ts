import {
  computeKnowledgePackDigest,
  knowledgePackSchema,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import trainedV1Raw from "./trained-v1.json" with { type: "json" };

function loadGlobalModelV1(): KnowledgePack {
  const parsed = knowledgePackSchema.parse(trainedV1Raw);
  const expectedDigest = computeKnowledgePackDigest(parsed);
  if (parsed.digest !== undefined && parsed.digest !== expectedDigest) {
    throw new Error(
      `global_model_v1.digest_mismatch:expected=${expectedDigest},actual=${parsed.digest}`
    );
  }
  return parsed.digest !== undefined ? parsed : { ...parsed, digest: expectedDigest };
}

/**
 * Deterministically assembled, domain-neutral L1 Global Model v1 combining FluxIQ seed primitives,
 * official Schema.org JSON-LD (Apache 2.0) ontology, official Open English WordNet YAML (CC BY 4.0)
 * synsets, and verified stratified L1 FactRules.
 */
export const FLUXIQ_GLOBAL_MODEL_V1: KnowledgePack = loadGlobalModelV1();
