import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../harness-options/index.ts";
import { assertAutomationStudioLlmDomainSystemInstructions } from "./validate.ts";
import { automationStudioLlmEvidenceRuntimeBindingSnapshot } from "./binding-snapshot.ts";

/**
 * The binding as it will be held, its system instructions checked (`./validate.ts`).
 * Called by the service wherever a runtime is bound -- the constructor option and
 * `bindLlmEvidenceRuntime` -- so a text Core would refuse is refused there,
 * before any build starts.
 */
export function automationStudioLlmEvidenceRuntimeBindingChecked<Binding extends AutomationStudioLlmEvidenceRuntimeBinding | undefined>(binding: Binding): Binding {
  if (!binding) return binding;
  return automationStudioLlmEvidenceRuntimeBindingSnapshot(binding, {
    systemInstructions: binding.systemInstructions === undefined ? undefined : assertAutomationStudioLlmDomainSystemInstructions(binding.systemInstructions, binding.domainId)
  });
}
