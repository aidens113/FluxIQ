import {
  computeKnowledgePackDigest,
  type KnowledgePack,
  type KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import { CORE_LEXICON_ENTRIES } from "./core-lexicon.ts";
import { GLOBAL_L1_RULES } from "./l1-rules.ts";
import { GLOBAL_TAXONOMY_FACTS } from "./taxonomy-facts.ts";

const GLOBAL_MODEL_V0_PAYLOAD: KnowledgePackDigestInput = {
  schemaVersion: "1.0.0",
  id: "fluxiq.global-model.v0",
  version: "0.1.0",
  name: "FluxIQ Global Model v0",
  description:
    "Domain-neutral seed Global Model combining Schema.org-inspired taxonomy, curated task/control lexicon, and stratified L1 fact rules.",
  layer: "l1_global",
  license: "Apache-2.0 / CC-BY-4.0 curated",
  facts: [...GLOBAL_TAXONOMY_FACTS],
  lexicon: [...CORE_LEXICON_ENTRIES],
  rules: [...GLOBAL_L1_RULES]
};

/** Seed domain-neutral L1 Global Model KnowledgePack with canonical SHA-256 digest. */
export const FLUXIQ_GLOBAL_MODEL_V0: KnowledgePack = {
  ...GLOBAL_MODEL_V0_PAYLOAD,
  digest: computeKnowledgePackDigest(GLOBAL_MODEL_V0_PAYLOAD)
};
