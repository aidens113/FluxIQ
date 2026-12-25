import { z } from "zod";

export const NODE_AGENCY_KINDS = [
  "passive_indicator",
  "interactive_control",
  "container",
  "dynamic_agent"
] as const;

/** Domain-neutral agency role of an environment node (indicator, control, container, or exogenous actor). */
export const nodeAgencyKindSchema = z.enum(NODE_AGENCY_KINDS);

export type NodeAgencyKind = z.infer<typeof nodeAgencyKindSchema>;
