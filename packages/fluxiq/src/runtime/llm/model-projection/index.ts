// What a bound domain lets a model read: the projection it declares on its
// evidence runtime, and the provider decorator that applies it to every request
// made for that domain's work (`../domain-instructions/resolver.ts` puts it on).
export type { AutomationStudioLlmModelProjection } from "./projection.ts";
export { automationStudioLlmProjectedEach } from "./projected-each.ts";
export { automationStudioLlmProviderWithModelProjection } from "./provider.ts";
