import type { Need } from "@fluxiq/contracts/fluxnode";

/**
 * The JSON body Core POSTs to a developer's endpoint. The need is copied field by field, so only
 * what `Need` holds leaves the engine (its live-view link included) and nothing a caller attached
 * beside it does: never environment content, typed values, tokens or the project's id.
 */
export function handOffRequestBody(input: { need: Need; handOffId: string; untilMs: number; callbackUrl: string; token: string }): string {
  const { need } = input;
  const permission = need.permission === null ? null : { sentence: need.permission.sentence, consequences: [...need.permission.consequences] };
  return JSON.stringify({
    apiVersion: 1,
    handOffId: input.handOffId,
    untilMs: input.untilMs,
    need: {
      needId: need.needId,
      kind: need.kind,
      text: need.text,
      step: { label: need.step.label },
      where: need.where,
      run: { runId: need.run.runId, fluxNodeRunId: need.run.fluxNodeRunId },
      liveView: need.liveView,
      deadlineAtMs: need.deadlineAtMs,
      permission
    },
    callback: { url: input.callbackUrl, token: input.token }
  });
}
