/**
 * The statuses a client may report for an action, in order of the wire:
 * Core's own five, plus two. `interrupted`: the client lost the command in flight
 * (its background worker stopped, or its channel to the page closed) and does
 * not know whether the act happened. `person_needed`: the client met what only a
 * person can get past (a check, a sign-in), which is never the model's to answer.
 * Core reads it as `failed` with a failure record of category
 * `user_intervention_required`, the client's own where it sent one.
 *
 * Core reads `interrupted` as an answer that was lost: whether the act can last
 * or not (`ClientGatewayActionCommand.lasting`), it is `unknown`, its outcome
 * uncertain (`effect: "ambiguous"`), whatever record comes with it, because a
 * client that does not know whether the act happened cannot know that it did
 * nothing. What it did is settled by looking at what the environment shows after
 * it, never by a guess. `unknown` and `timed_out` are read the same way. A
 * client may also say `interrupted` as `payload.status` beside another status,
 * and Core reads it the same.
 */
export const CLIENT_GATEWAY_REPORTED_ACTION_STATUSES = Object.freeze(["succeeded", "failed", "timed_out", "cancelled", "unknown", "interrupted", "person_needed"] as const);
export type ClientGatewayReportedActionStatus = (typeof CLIENT_GATEWAY_REPORTED_ACTION_STATUSES)[number];
