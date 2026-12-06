import { humannessSchema } from "@fluxiq/contracts/automation";
import { automationStudioSettingEntry } from "../../../../runtime/run-settings/index.ts";

/**
 * The humanness level a Flow stores for itself (`metadata.humanness`), or a Flow-scoped
 * `humanness` setting from the current run's settings frame, or undefined when it has none of its
 * own, so the run falls through to the person's starting value. A stored value no save would have
 * taken reads as none.
 */
export function automationStudioFlowHumanness(metadata: { humanness?: unknown } | null | undefined): number | undefined {
  const parsed = humannessSchema.safeParse(metadata?.humanness);
  if (parsed.success) return parsed.data;
  const entry = automationStudioSettingEntry("humanness");
  if (entry !== undefined && entry.setBy === "project" && entry.from?.startsWith("flow:")) {
    const scoped = humannessSchema.safeParse(entry.value);
    if (scoped.success) return scoped.data;
  }
  return undefined;
}
