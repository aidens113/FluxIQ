import { z } from "zod";
import { conditionClauseSchema } from "../rules/index.ts";
import { evidenceGradeSchema, knowledgeLayerSchema, scoreBreakdownSchema } from "../scoring/index.ts";

export const RUNNER_UP_REASONS = [
  "outranked",
  "precondition_unknown",
  "precondition_false",
  "needs_refinement",
  "blocked_by_safety",
  "cycle_detected"
] as const;

export const runnerUpReasonSchema = z.enum(RUNNER_UP_REASONS);

export type RunnerUpReason = z.infer<typeof runnerUpReasonSchema>;

export const PROOF_RULE_KINDS = ["fact", "transition", "method"] as const;

export const proofRuleKindSchema = z.enum(PROOF_RULE_KINDS);

export type ProofRuleKind = z.infer<typeof proofRuleKindSchema>;

export const contrastiveRunnerUpSchema = z
  .object({
    ruleId: z.string().min(1),
    ruleKind: proofRuleKindSchema,
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    reason: runnerUpReasonSchema,
    scoreBreakdown: scoreBreakdownSchema.optional(),
    failedConditions: z.array(conditionClauseSchema).optional(),
    detail: z.string().min(1).optional()
  })
  .strict();

export type ContrastiveRunnerUp = z.infer<typeof contrastiveRunnerUpSchema>;
