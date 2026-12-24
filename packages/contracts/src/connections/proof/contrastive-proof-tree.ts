import { z } from "zod";
import { factTermSchema } from "../facts/index.ts";
import { transitionActionSpecSchema } from "../rules/index.ts";
import { evidenceGradeSchema, knowledgeLayerSchema, scoreBreakdownSchema } from "../scoring/index.ts";
import { derivationStepSchema } from "./derivation-step.ts";
import { contrastiveRunnerUpSchema, proofRuleKindSchema } from "./runner-up.ts";

export const winningDecisionSchema = z
  .object({
    ruleId: z.string().min(1),
    ruleKind: proofRuleKindSchema,
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    bindings: z.record(z.string().min(1), factTermSchema),
    scoreBreakdown: scoreBreakdownSchema,
    action: transitionActionSpecSchema.optional()
  })
  .strict();

export type WinningDecision = z.infer<typeof winningDecisionSchema>;

/** Snapshot-replayable proof trace explaining why the winner fired and why runner-ups did not. */
export const contrastiveProofTreeSchema = z
  .object({
    id: z.string().min(1),
    snapshotId: z.string().min(1),
    modelDigest: z.string().min(1),
    stepIndex: z.number().int().nonnegative(),
    decidedAtMs: z.number().nonnegative(),
    goalId: z.string().min(1).optional(),
    winner: winningDecisionSchema.optional(),
    scoreBreakdown: scoreBreakdownSchema.optional(),
    derivation: z.array(derivationStepSchema),
    runnerUps: z.array(contrastiveRunnerUpSchema)
  })
  .strict();

export type ContrastiveProofTree = z.infer<typeof contrastiveProofTreeSchema>;
