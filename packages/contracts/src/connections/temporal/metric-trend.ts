import { z } from "zod";

export const METRIC_TRENDS = [
  "increasing",
  "decreasing",
  "stable",
  "oscillating",
  "unknown"
] as const;

/** Qualitative rate-of-change classification of a tracked metric across recent observations. */
export const metricTrendSchema = z.enum(METRIC_TRENDS);

export type MetricTrend = z.infer<typeof metricTrendSchema>;
