// Core's words for what a running command waits on, from its client's
// `client.action_progress` (t1099): the event's label, for a client that does
// not read `status`, and the status's `text`, the specifics a client says after
// the kind's own sentence ("Trying again: the target changed before the action",
// `ui/activity-status/status-words.ts`). Product UI text, not model guidance:
// plain, generic, never a site's or a scenario's names, never a code.

import type { ClientGatewayActionProgress, ClientGatewayActionProgressKind, ClientGatewayActionProgressReason, ClientGatewayActivityStatus } from "@fluxiq/contracts/client-gateway";

type WaitKind = Exclude<ClientGatewayActionProgressKind, "acting">;
type Said = { readonly label: string; readonly text?: string };

/** What each wait says when no reason of its own applies. A record, so a kind added to the contract fails to compile here until it is worded. */
const BY_KIND: Readonly<Record<WaitKind, Said>> = Object.freeze({
  humanness: { label: "Pausing like a person would" },
  page_loading: { label: "Waiting for loading to finish" },
  site_pace: { label: "Slowing down: the service asked FluxIQ to wait" },
  retrying: { label: "Trying the step again" }
});

/**
 * Each reason, with the one kind it belongs to; a reason sent with another
 * kind is not said. A switch over the contract's reasons rather than a table
 * keyed by them, so Core declares no property named for one domain's thing (a
 * browser tab); a reason added to the contract still fails to compile here
 * until it is worded.
 */
function reasonSaid(reason: ClientGatewayActionProgressReason): Said & { readonly kind: WaitKind } {
  switch (reason) {
    case "loading":
      return { kind: "page_loading", label: "Waiting for loading to finish" };
    case "new_tab":
      return { kind: "page_loading", label: "Waiting for the new destination to load", text: "Waiting for the new destination to load" };
    case "navigation":
      return { kind: "page_loading", label: "Waiting for the destination to load", text: "Waiting for the destination to load" };
    case "page_busy":
      return { kind: "page_loading", label: "Waiting for the target to finish what it is doing", text: "Waiting for the target to finish what it is doing" };
    case "rate_limited":
      return { kind: "site_pace", label: "Slowing down: the service asked FluxIQ to wait", text: "the service asked FluxIQ to wait" };
    case "loads_spaced":
      return { kind: "site_pace", label: "Slowing down: spacing requests to this service", text: "spacing requests to this service" };
    case "target_missing":
      return { kind: "retrying", label: "Trying again: the action target was not available yet", text: "the action target was not available yet" };
    case "page_changed":
      return { kind: "retrying", label: "Trying again: the target changed before the action", text: "the target changed before the action" };
    case "in_the_way":
      return { kind: "retrying", label: "Trying again: something was blocking the action", text: "something was blocking the action" };
    case "control_disabled":
      return { kind: "retrying", label: "Trying again: the control was not ready to use", text: "the control was not ready to use" };
    case "ignored_press":
      return { kind: "retrying", label: "Trying again: the target did not respond to the action", text: "the target did not respond to the action" };
    default: {
      const unworded: never = reason;
      return unworded;
    }
  }
}

/** What FluxIQ says while it acts with no wait named and no row of its own to repeat. */
const ACTING_LABEL = "Carrying out the action";

/**
 * The label and live status for a client's progress on a running command.
 * A wait becomes its kind's status with Core's own text for the reason, and
 * the client's stated `seconds`; `humanness` has no text. `acting` -- the wait
 * is over -- clears the status (`null`) and says again what the work is doing:
 * `startedLabel`, the row the unit of work had started (its step or act), or
 * Core's generic words when there is none.
 */
export function automationStudioActivityProgressWords(progress: ClientGatewayActionProgress, startedLabel?: string): { label: string; status: ClientGatewayActivityStatus | null } {
  if (progress.kind === "acting") return { label: startedLabel?.trim() || ACTING_LABEL, status: null };
  const reason = progress.reason === undefined ? undefined : reasonSaid(progress.reason);
  const said: Said = reason !== undefined && reason.kind === progress.kind ? reason : BY_KIND[progress.kind];
  return {
    label: said.label,
    status: {
      kind: progress.kind,
      ...(said.text === undefined ? {} : { text: said.text }),
      ...(progress.seconds === undefined ? {} : { seconds: progress.seconds })
    }
  };
}
