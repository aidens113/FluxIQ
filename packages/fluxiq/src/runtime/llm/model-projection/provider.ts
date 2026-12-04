import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../harness/index.ts";
import { automationStudioLlmContextWithOwnSlots } from "./own-slots.ts";
import type { AutomationStudioLlmModelProjection } from "./projection.ts";

/**
 * A provider that sends every request's context as the bound domain lets a
 * model read it (`./projection.ts`).
 *
 * **Why here.** Many parts of Core write text for a model from what a domain
 * gave them: the draft a saved Flow is read back into, the trail a judge reads,
 * what a repair is told. Each is a place a value the domain never shows could
 * reach a model, and a part added later would be another. Every one of them
 * reaches a provider the service resolved for the domain's work, so the domain's
 * projection is applied once, here, and covers them all
 * (`../domain-instructions/resolver.ts` puts it on every resolved provider).
 *
 * **Core's own slots.** What Core and the person wrote (the instructions, the
 * policy, the tools and the schemas a decision is held to) is nothing the domain
 * gave and is sent as it is, whatever the projection answers for it
 * (`./own-slots.ts`).
 *
 * **Failing closed.** A projection that throws, or answers anything but a plain
 * object, stops the request: nothing is sent rather than the unprojected text.
 * Absent, the provider is returned unchanged and every request is exactly what
 * it was, which is how a domain that declares no projection keeps today's input.
 */
export function automationStudioLlmProviderWithModelProjection(provider: AutomationStudioLlmProvider, project: AutomationStudioLlmModelProjection | undefined): AutomationStudioLlmProvider {
  if (!project) return provider;
  const projected = (request: AutomationStudioLlmTaskRequest): AutomationStudioLlmTaskRequest => ({ ...request, context: projectedContext(project, request.context as unknown as JsonObject) as unknown as AutomationStudioLlmTaskRequest["context"] });
  const measureInput = provider.measureInput;
  const estimateCostUsd = provider.estimateCostUsd;
  const servedBy = provider.servedBy;
  return {
    metadata: provider.metadata,
    runTask: async (request, execution) => await provider.runTask(projected(request), execution),
    ...(provider.whenReady ? { whenReady: async (request: AutomationStudioLlmTaskRequest, execution?: { signal?: AbortSignal }) => await provider.whenReady?.(projected(request), execution) } : {}),
    ...(provider.observeHolds ? { observeHolds: provider.observeHolds.bind(provider) } : {}),
    ...(measureInput ? { measureInput: (request: AutomationStudioLlmTaskRequest) => measureInput.call(provider, projected(request)) } : {}),
    ...(estimateCostUsd ? { estimateCostUsd: (tokens: { inputTokens: number; outputTokens: number }) => estimateCostUsd.call(provider, tokens) } : {}),
    // A provider that routes by role names the one that serves a request; that one projects too (`../role-routing/`).
    ...(servedBy ? { servedBy: (request: AutomationStudioLlmTaskRequest) => automationStudioLlmProviderWithModelProjection(servedBy.call(provider, request), project) } : {})
  };
}

function projectedContext(project: AutomationStudioLlmModelProjection, context: JsonObject): JsonObject {
  const answer: unknown = project(context);
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) {
    throw new Error("The bound domain's model projection did not answer the request's context as an object, so the request was not sent.");
  }
  return automationStudioLlmContextWithOwnSlots(context, answer as JsonObject);
}
