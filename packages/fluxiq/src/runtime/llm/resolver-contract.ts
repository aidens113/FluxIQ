// The contract between Automation Studio and the host's LLM provider
// resolver: what a run asks the resolver for, and the provider and default
// limits it gets back. Nothing here authorizes spending: the resolver hands
// back a provider on the caller's own key, and the run's purse bounds it. A
// resolution names no money: a run's purse is its budget, held lower only by a
// Flow's chosen limit and the Lab's test ceiling
// (`../answer-first/attempt-purse/budget-usd.ts`), never by its model setup.
import type { JsonObject } from "../../core/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTokenLimits } from "./harness/index.ts";
import type { AutomationStudioLlmModelCaller } from "./model-caller.ts";

export type AutomationStudioLlmProviderResolution = {
  provider: AutomationStudioLlmProvider;
  tokenLimits?: Partial<AutomationStudioLlmTokenLimits>;
  /** The whole run's token budget, when the resolver sets one. It caps the run however many calls it may make. */
  maxTotalTokensPerRun?: number;
  timeoutMs?: number;
};

export type AutomationStudioLlmProviderResolverInput = {
  projectId: string;
  flowId: string;
  providerId?: string;
  modelId?: string;
  metadata?: JsonObject;
  /** The person the call is made for, whose configured key pays. Absent for a run nobody is watching. */
  caller?: AutomationStudioLlmModelCaller;
  /**
   * A key another person lent to the workspace (chosen for it and offered by its holder, the rule the chat uses),
   * which the call uses when the Flow names no key of its own. Secret Keys checks both consents on release.
   */
  lentKey?: { keyId: string; ownerUserId: string };
};
