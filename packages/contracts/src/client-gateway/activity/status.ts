/**
 * What a unit of work is waiting on right now, on an activity event that says
 * so (t1099, user 2026-11-28: "I have no idea as user if a delay is due to
 * humanness, model thinking, etc."). A client words it as its one live status
 * line and times it from when the status arrived, so a person always knows
 * what FluxIQ is doing and why it waits.
 *
 * - `thinking`: an AI model call is in flight; `role` says what for.
 * - `humanness`: a pause the humanness setting adds, so input looks like a person's.
 * - `page_loading`: the page, a new tab or the next page is still loading or busy.
 * - `site_pace`: slowing down because the site asked FluxIQ to wait, or FluxIQ spaces its loads there.
 * - `retrying`: waiting before trying a step again.
 * - `model_service`: the AI model service is not answering; FluxIQ waits, then asks again.
 * - `person`: waiting for the person's answer.
 *
 * An event without `status` says FluxIQ is not waiting on anything named
 * here: it is doing what its label and row say. Optional and additive: a
 * client that does not know it reads the event as before, and a client that
 * does not know a `kind` ignores the field.
 */
export const CLIENT_GATEWAY_ACTIVITY_STATUS_KINDS = Object.freeze(["thinking", "humanness", "page_loading", "site_pace", "retrying", "model_service", "person"] as const);
export type ClientGatewayActivityStatusKind = (typeof CLIENT_GATEWAY_ACTIVITY_STATUS_KINDS)[number];

/**
 * What a `thinking` status's model call is for:
 *
 * - `next_step`: deciding the next step (a build, an attempt, a supervisor, a loop decision);
 * - `result_check`: the result check (the judge) reading whether the result answers the request;
 * - `diagnosis`: working out why a step went wrong;
 * - `repair`: working out how to fix a step or the Flow;
 * - `plan_check`: checking a proposed Flow or plan.
 */
export const CLIENT_GATEWAY_ACTIVITY_THINKING_ROLES = Object.freeze(["next_step", "result_check", "diagnosis", "repair", "plan_check"] as const);
export type ClientGatewayActivityThinkingRole = (typeof CLIENT_GATEWAY_ACTIVITY_THINKING_ROLES)[number];

export type ClientGatewayActivityStatus = {
  kind: ClientGatewayActivityStatusKind;
  /** On `thinking` only. */
  role?: ClientGatewayActivityThinkingRole;
  /**
   * Core's own short words for the specifics, said after the kind's sentence
   * ("the page changed before the press"). Never page data, a code or an id;
   * Core bounds it to 120 characters.
   */
  text?: string;
  /** The wait's length in whole seconds, when it is known before it starts (a stated or computed wait). */
  seconds?: number;
};
