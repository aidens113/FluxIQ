import type { AutomationStudioGraphExecutionOptions, AutomationStudioLadderRungKind } from "../index.ts";
import { automationStudioAnnouncedWait } from "../pacing/index.ts";

/** Why a step is tried again, in a person's words, by the rung that chose to. */
const REASON: Readonly<Record<AutomationStudioLadderRungKind, string>> = Object.freeze({
  skip_satisfied_node: "checking whether the step already happened",
  await_recorded_state: "the target was not ready for the step yet",
  clear_interference: "something was blocking the action",
  retry_node: "the step did not work the first time"
});

/**
 * The wait before a step is tried again, told as it is taken (t1099): when the
 * site asked FluxIQ to slow down it is `site_pace`; any other is `retrying`
 * with the reason in plain words. The status ends with the wait, so a retried
 * attempt that emits nothing at once leaves nothing showing. Under 400 ms it
 * announces nothing (`../pacing/announced-wait.ts`).
 */
export async function automationStudioStepRetryWait(
  options: Pick<AutomationStudioGraphExecutionOptions, "delay" | "signal">,
  input: { waitMs: number; rung: AutomationStudioLadderRungKind; siteAsked: boolean }
): Promise<void> {
  await automationStudioAnnouncedWait(options, input.waitMs, input.siteAsked
    ? { kind: "site_pace", label: "Slowing down: the service asked FluxIQ to wait", text: "the service asked FluxIQ to wait" }
    : { kind: "retrying", label: "Trying the step again", text: REASON[input.rung] });
}
