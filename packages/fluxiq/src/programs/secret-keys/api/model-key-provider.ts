import { normalizeModelProviderId } from "@fluxiq/contracts/platform";
import type { SaveModelKeyProvider } from "./contracts.ts";

type ModelKeyFields = { kind: string; enabled: boolean; provider?: string | undefined };

/**
 * The canonical provider a model call with this key would reach across all 27
 * catalog providers; undefined when the key is disabled, non-LLM, or unrecognized.
 */
export function secretKeyModelProvider(key: ModelKeyFields): SaveModelKeyProvider | undefined {
  if (key.kind !== "llm" || !key.enabled) return undefined;
  return normalizeModelProviderId(key.provider);
}
