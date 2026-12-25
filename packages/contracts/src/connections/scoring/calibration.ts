import { z } from "zod";

export const CALIBRATION_METHODS = ["beta_binomial", "isotonic"] as const;

export const calibrationMethodSchema = z.enum(CALIBRATION_METHODS);

export type CalibrationMethod = z.infer<typeof calibrationMethodSchema>;

/**
 * Held-out empirical calibration statistics for a rule or hypothesis.
 * Kept strictly separate from ordinal `EvidenceGrade` and `evidenceConfidenceScore`,
 * which express symbolic priority ranks rather than probabilities.
 */
export const calibrationStatsSchema = z
  .object({
    method: calibrationMethodSchema,
    version: z.string().min(1),
    supportCount: z.number().int().nonnegative(),
    counterevidenceCount: z.number().int().nonnegative(),
    pointEstimate: z.number().finite().min(0).max(1),
    lowerBound90: z.number().finite().min(0).max(1),
    upperBound90: z.number().finite().min(0).max(1),
    heldOutBrierScore: z.number().finite().min(0).max(1).optional()
  })
  .strict()
  .refine((stats) => stats.supportCount + stats.counterevidenceCount > 0, {
    message: "CalibrationStats requires at least one observed sample (supportCount + counterevidenceCount > 0)."
  })
  .refine(
    (stats) => stats.lowerBound90 <= stats.pointEstimate && stats.pointEstimate <= stats.upperBound90,
    {
      message: "CalibrationStats must satisfy lowerBound90 <= pointEstimate <= upperBound90."
    }
  );

export type CalibrationStats = z.infer<typeof calibrationStatsSchema>;
