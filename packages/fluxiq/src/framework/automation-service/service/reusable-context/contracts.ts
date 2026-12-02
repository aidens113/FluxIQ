import type { AutomationStudioProjectContentProtection, AutomationStudioReusableLlmContextRecord } from "../../../persistence/automation/index.ts";

// The reusable LLM context feature as a host configures it and reads its
// status back. A host's fresh-evidence selector (`selectForFreshEvidence`) went
// with the legacy run that called it (t1114 B16): a host that still passes one
// has it ignored, never refused.

export type AutomationStudioReusableLlmContextOption = {
  enabled?: boolean;
  contentProtection?: AutomationStudioProjectContentProtection;
};

export type AutomationStudioReusableLlmContextHostConfiguration = {
  enabled: true;
  contentProtection: AutomationStudioProjectContentProtection;
};

export type AutomationStudioReusableLlmContextSummary = Omit<AutomationStudioReusableLlmContextRecord, "promptProjection">;
export type AutomationStudioReusableLlmContextFeatureStatus = {
  enabled: boolean;
  writeEnabled: boolean;
  contentProtection: string;
  blockerCode?: "reusable_context.content_protection_unavailable";
};
