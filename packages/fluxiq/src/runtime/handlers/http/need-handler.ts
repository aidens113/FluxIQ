import type { Need, NeedFinal } from "@fluxiq/contracts/fluxnode";
import type {
  AutomationStudioNeedCancelReason,
  AutomationStudioNeedHandler,
  AutomationStudioNeedHandlerContext,
  AutomationStudioNeedOutcome,
  AutomationStudioNeedRelayFinal,
  AutomationStudioNeedRelayOutcome
} from "../types.ts";
import { automationStudioHandOffOutcomePath } from "./callback/index.ts";
import { handOffReplyOutcome, handOffRequestBody, sendHandOffWithRetries } from "./request/index.ts";
import { createGuardedHandOffSend } from "./send/index.ts";
import type { AutomationStudioHttpNeedHandlerDeps, AutomationStudioHttpNeedHandlerRegistration } from "./types.ts";

const GUARD_REFUSED_RESOLVE: AutomationStudioNeedRelayFinal = { outcome: "declined", reason: "refused_by_guard", note: "A permission question is answered only by a person; the handler's 'resolved' was refused." };

function declined(reason: AutomationStudioNeedRelayFinal["reason"], note?: string): AutomationStudioNeedRelayFinal {
  return note === undefined ? { outcome: "declined", reason } : { outcome: "declined", reason, note };
}

/** The last word for a turn that stopped: its deadline passed, or it was ended early. */
function stopped(context: AutomationStudioNeedHandlerContext): AutomationStudioNeedRelayFinal {
  return context.now() >= context.deadlineAtMs ? declined("deadline") : declined("cancelled");
}

/** A relayed need's outcome: a `resolved` from outside becomes declined `refused_by_guard`. */
function relayOnly(outcome: AutomationStudioNeedOutcome): AutomationStudioNeedRelayOutcome {
  const guard = (final: NeedFinal): AutomationStudioNeedRelayFinal => (final.outcome === "resolved" ? GUARD_REFUSED_RESOLVE : final);
  if (outcome.outcome !== "handed_off") return guard(outcome);
  return { outcome: "handed_off", untilMs: outcome.untilMs, ...(outcome.reference === undefined ? {} : { reference: outcome.reference }), final: outcome.final.then(guard) };
}

/**
 * The first-party HTTP hand-off handler: it POSTs a need to the developer's own endpoint, signed
 * with the registration's secret, and reads the answer. 200 `resolved` gets past the need; 200 or
 * 202 `handed_off` gives the endpoint until the earlier of its `untilMs` and this turn's deadline,
 * with `final` settled by the signed callback or, when that time runs out, declined `deadline` (a
 * plain wait for the next handler, never a failure). A permission question is relayed only.
 */
export function automationStudioHttpNeedHandler(id: string, registration: AutomationStudioHttpNeedHandlerRegistration, deps: AutomationStudioHttpNeedHandlerDeps): AutomationStudioNeedHandler {
  const send = deps.fetch ?? createGuardedHandOffSend();
  const now = deps.now ?? Date.now;
  const callbackBase = deps.callbackBase.replace(/\/+$/u, "");

  async function turn(need: Need, context: AutomationStudioNeedHandlerContext, permission: boolean): Promise<AutomationStudioNeedOutcome> {
    if (context.signal.aborted) return stopped(context);
    let secret: string | undefined;
    try {
      secret = await deps.resolveSecret(registration.secretRef);
    } catch (error) {
      return declined("unavailable", `The handler's signing secret could not be read (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (secret === undefined || secret === "") return declined("unavailable", "The handler's signing secret is not stored.");
    const deadlineAtMs = context.deadlineAtMs;
    const opened = deps.handOffs.open({ handlerId: id, needId: need.needId, permission, secret, untilMs: deadlineAtMs });
    const body = handOffRequestBody({ need, handOffId: opened.handOffId, untilMs: deadlineAtMs, callbackUrl: `${callbackBase}${automationStudioHandOffOutcomePath(opened.handOffId)}`, token: opened.token });
    const sent = await sendHandOffWithRetries({ send, url: registration.url, secret, body, handOffId: opened.handOffId, deadlineAtMs, signal: context.signal, now, retryWaitsMs: deps.retryWaitsMs });
    const ending = (final: NeedFinal): NeedFinal => {
      deps.handOffs.end(opened.handOffId, final);
      return final;
    };
    if (sent.kind === "refused") return ending(declined("refused_by_guard", sent.refusal.reason));
    if (sent.kind === "deadline") return ending(declined("deadline"));
    if (sent.kind === "stopped") return ending(stopped(context));
    if (sent.kind === "unavailable") return ending(declined("unavailable", sent.note));
    const answer = handOffReplyOutcome(sent.reply);
    if (answer.kind === "final") return ending(answer.final);
    const untilMs = Math.min(answer.untilMs ?? deadlineAtMs, deadlineAtMs);
    deps.handOffs.handOver(opened.handOffId, untilMs);
    const onAbort = (): void => deps.handOffs.end(opened.handOffId, stopped(context));
    context.signal.addEventListener("abort", onAbort, { once: true });
    void opened.final.then(() => context.signal.removeEventListener("abort", onAbort));
    if (context.signal.aborted) onAbort();
    return { outcome: "handed_off", untilMs, reference: opened.handOffId, final: opened.final };
  }

  return {
    id,
    kinds: [...registration.kinds],
    handle: (need, context) => turn(need, context, false),
    relay: async (need, context) => relayOnly(await turn(need, context, true)),
    cancel: (needId: string, why: AutomationStudioNeedCancelReason) => {
      deps.handOffs.endNeed(id, needId, declined(why));
    }
  };
}
