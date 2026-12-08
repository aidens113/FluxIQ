// The need a handler is told, built from the ask and what the port knows of its run.
//
// Little leaves the run: the question as the person sees it, the step's label (none: an ask carries
// none of its own), where the run is and its live view only when the port was told them, and for a
// permission question the gate's own sentence and act classes. Never environment content, typed
// values, tokens or the project's id.

import type { Need, NeedKind } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioAsk } from "../../../interaction/index.ts";
import type { AutomationStudioNeedContext } from "../types.ts";

export function automationStudioNeed(input: { ask: AutomationStudioAsk; kind: NeedKind; context: AutomationStudioNeedContext | undefined; deadlineAtMs: number | null }): Need {
  const { ask, kind, context } = input;
  return {
    needId: ask.askId,
    kind,
    text: ask.text,
    step: { label: null },
    where: text(context?.where?.()),
    run: { runId: context?.runId ?? null, fluxNodeRunId: context?.fluxNodeRunId ?? null },
    liveView: text(context?.liveView?.()),
    deadlineAtMs: input.deadlineAtMs,
    permission: kind === "permission" ? { sentence: ask.permissionRequest?.sentence ?? ask.text, consequences: [...(ask.consequences ?? [])] } : null
  };
}

function text(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
