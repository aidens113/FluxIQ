import { z } from "zod";
import { factAtomSchema } from "../facts/index.ts";
import { viewStateDiffSchema } from "../observations/index.ts";
import { conditionClauseSchema, transitionActionSpecSchema } from "../rules/index.ts";

export const KNOWLEDGE_GAP_KINDS = [
  "missing_entity_grounding",
  "unknown_action_effect",
  "missing_decomposition",
  "unexpected_transition",
  "precondition_blocked"
] as const;

export const knowledgeGapKindSchema = z.enum(KNOWLEDGE_GAP_KINDS);

export type KnowledgeGapKind = z.infer<typeof knowledgeGapKindSchema>;

/** Structured open-world gap emitted when symbolic reasoning cannot proceed deterministically. */
export const knowledgeGapSchema = z
  .object({
    id: z.string().min(1),
    kind: knowledgeGapKindSchema,
    stepIndex: z.number().int().nonnegative(),
    snapshotId: z.string().min(1),
    detectedAtMs: z.number().nonnegative(),
    summary: z.string().min(1),
    goal: factAtomSchema.optional(),
    missingConditions: z.array(conditionClauseSchema).optional(),
    candidateRuleIds: z.array(z.string().min(1)).optional(),
    candidateNodeIds: z.array(z.string().min(1)).optional(),
    actionAttempted: transitionActionSpecSchema.optional(),
    observedDiff: viewStateDiffSchema.optional(),
    proofTreeId: z.string().min(1).optional(),
    recoverableBySafeProbe: z.boolean().optional()
  })
  .strict();

export type KnowledgeGap = z.infer<typeof knowledgeGapSchema>;
