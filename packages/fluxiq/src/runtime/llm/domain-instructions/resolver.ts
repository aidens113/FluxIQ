import type { AutomationStudioLlmProvider } from "../harness/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../harness-options/index.ts";
import { automationStudioLlmProviderWithModelProjection, type AutomationStudioLlmModelProjection } from "../model-projection/index.ts";
import { automationStudioLlmProviderWithDomainInstructions } from "./provider.ts";

type Resolved = AutomationStudioLlmProvider | { provider: AutomationStudioLlmProvider } | undefined;

/**
 * A provider resolver whose every provider sends the bound domain's
 * instructions (`./provider.ts`), and sends each request's context as the
 * domain lets a model read it (`projectForModel`, `../model-projection/`).
 *
 * The service wraps each resolver it holds -- the host's execution resolver
 * and the standing result-check resolver -- once, where it is stored, so
 * every caller that reaches a provider through either gets one that stamps
 * and projects. The binding is read when a provider is resolved, not when the
 * resolver is wrapped, because a host may bind the runtime after the resolver.
 * A resolution comes back with every other field as it was; a binding with
 * neither instructions nor a projection returns it untouched.
 */
export function automationStudioLlmResolverWithDomainInstructions<Input, Result extends Resolved>(
  resolver: ((input: Input) => Result | Promise<Result>) | undefined,
  binding: () => AutomationStudioLlmEvidenceRuntimeBinding | undefined
): ((input: Input) => Promise<Result>) | undefined {
  if (!resolver) return undefined;
  return async (input) => {
    const resolved = await resolver(input);
    const bound = binding();
    const instructions = bound?.systemInstructions ? { domainId: bound.domainId, ...bound.systemInstructions } : undefined;
    const projectForModel = bound?.projectForModel;
    const project: AutomationStudioLlmModelProjection | undefined = projectForModel ? (context) => projectForModel.call(bound, context) : undefined;
    if (!resolved || (!instructions && !project)) return resolved;
    const decorated = (provider: AutomationStudioLlmProvider): AutomationStudioLlmProvider => automationStudioLlmProviderWithDomainInstructions(automationStudioLlmProviderWithModelProjection(provider, project), instructions);
    if ("runTask" in resolved) return decorated(resolved) as Result;
    return { ...resolved, provider: decorated(resolved.provider) };
  };
}
