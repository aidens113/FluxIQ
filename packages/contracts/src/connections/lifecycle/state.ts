import { z } from "zod";

export const LIFECYCLE_STATES = [
  "absent",
  "draft",
  "pending",
  "active",
  "suspended",
  "completed",
  "failed",
  "cancelled",
  "expired",
  "archived",
  "deleted"
] as const;

/** Canonical domain-neutral entity lifecycle state. */
export const lifecycleStateSchema = z.enum(LIFECYCLE_STATES);

export type LifecycleState = z.infer<typeof lifecycleStateSchema>;

/** States that typically terminate an active lifecycle unless explicitly reopened by a machine definition. */
export const TERMINAL_LIFECYCLE_STATES: readonly LifecycleState[] = [
  "completed",
  "failed",
  "cancelled",
  "expired",
  "archived",
  "deleted"
] as const;
