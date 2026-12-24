import { z } from "zod";
import { factAtomSchema, factTermSchema, type FactAtom, type FactTerm } from "../facts/index.ts";
import {
  evidenceGradeSchema,
  knowledgeLayerSchema,
  type EvidenceGrade,
  type KnowledgeLayer
} from "../scoring/index.ts";
import { truthValueSchema, type TruthValue } from "../truth/index.ts";

export const DERIVATION_STEP_KINDS = [
  "observation",
  "fact",
  "fact_rule",
  "transition_rule",
  "method_rule"
] as const;

export const derivationStepKindSchema = z.enum(DERIVATION_STEP_KINDS);

export type DerivationStepKind = z.infer<typeof derivationStepKindSchema>;

export type DerivationStep = {
  id: string;
  kind: DerivationStepKind;
  sourceId: string;
  atom: FactAtom;
  truth: TruthValue;
  bindings?: Record<string, FactTerm> | undefined;
  layer?: KnowledgeLayer | undefined;
  evidenceGrade?: EvidenceGrade | undefined;
  children?: DerivationStep[] | undefined;
};

export const derivationStepSchema: z.ZodType<DerivationStep> = z.lazy(() =>
  z
    .object({
      id: z.string().min(1),
      kind: derivationStepKindSchema,
      sourceId: z.string().min(1),
      atom: factAtomSchema,
      truth: truthValueSchema,
      bindings: z.record(z.string().min(1), factTermSchema).optional(),
      layer: knowledgeLayerSchema.optional(),
      evidenceGrade: evidenceGradeSchema.optional(),
      children: z.array(derivationStepSchema).optional()
    })
    .strict()
);
