import type { AutomationStudioResolvedActionEffect } from "../../../framework/automation-service/nodes/action-effect/index.ts";

/** Trusted call ownership supplied by the gate's host, never declaration JSON. */
export type AutomationStudioActionAssessmentSource = Readonly<{
  kind: "exploration_step" | "flow_step";
  id: string;
  ref: string;
}>;

export type AutomationStudioActionAssessmentSettled = Readonly<{
  effect: AutomationStudioResolvedActionEffect;
  permitted: boolean;
}>;

export type AutomationStudioActionAssessmentEvent =
  | Readonly<{ kind: "started"; identity: object; source?: AutomationStudioActionAssessmentSource }>
  | Readonly<{ kind: "settled"; identity: object; value: AutomationStudioActionAssessmentSettled }>;

/** Private observer: it sees each assessment and decides none, so ordinary permission is always in charge. */
export type AutomationStudioActionAssessmentScope = Readonly<{
  observe(event: AutomationStudioActionAssessmentEvent): void;
}>;

export type AutomationStudioActionAssessmentTicket = Readonly<{
  settle(value: AutomationStudioActionAssessmentSettled): void;
}>;
