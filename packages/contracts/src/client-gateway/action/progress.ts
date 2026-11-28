/**
 * `client.action_progress`: a client says, while a command runs, that it is
 * waiting on something a person should be told about (t1099). Core turns it
 * into an activity `status` on the unit of work that sent the command, in
 * Core's own words, and drops it when no unit is waiting on that command.
 *
 * The client sends one when a wait starts and is expected to be noticeable (it
 * has lasted, or will last, about 400 ms or more), and `acting` when the wait
 * is over and it is doing the act itself; the command's `client.action_result`
 * ends every wait. It never carries page data: `reason` is a closed set Core
 * words. An older Core ignores the message.
 *
 * - `humanness`: a pause the humanness setting adds.
 * - `page_loading`: waiting for the page (`reason`: `loading`, `new_tab`, `navigation`, `page_busy`).
 * - `site_pace`: the site asked to slow down (`rate_limited`), or loads there are spaced (`loads_spaced`).
 * - `retrying`: waiting before trying again (`target_missing`, `page_changed`, `in_the_way`, `control_disabled`, `ignored_press`).
 * - `acting`: the wait is over.
 */
export const CLIENT_GATEWAY_ACTION_PROGRESS_KINDS = Object.freeze(["humanness", "page_loading", "site_pace", "retrying", "acting"] as const);
export type ClientGatewayActionProgressKind = (typeof CLIENT_GATEWAY_ACTION_PROGRESS_KINDS)[number];

export const CLIENT_GATEWAY_ACTION_PROGRESS_REASONS = Object.freeze([
  "loading",
  "new_tab",
  "navigation",
  "page_busy",
  "rate_limited",
  "loads_spaced",
  "target_missing",
  "page_changed",
  "in_the_way",
  "control_disabled",
  "ignored_press"
] as const);
export type ClientGatewayActionProgressReason = (typeof CLIENT_GATEWAY_ACTION_PROGRESS_REASONS)[number];

export type ClientGatewayActionProgress = {
  /** The running command's id, as in its `client.action_result`. */
  commandId: string;
  kind: ClientGatewayActionProgressKind;
  reason?: ClientGatewayActionProgressReason;
  /** The wait's length in whole seconds, when the client knows it before it starts. */
  seconds?: number;
};
