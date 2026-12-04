/**
 * The statuses a client may report for an action, in order of the wire:
 * Core's own five, plus two. `interrupted`: the client lost the command in flight
 * (its background worker stopped, or its channel to the page closed) and does
 * not know whether the act happened. `person_needed`: the client met what only a
 * person can get past (a check, a sign-in), which is never the model's to answer.
 * Core reads it as `failed` with a failure record of category
 * `user_intervention_required`, the client's own where it sent one.
 *
 * Core reads `interrupted` the way it reads the wire status a client sent
 * before it existed (state-aware recovery plan, C8 and B3): a committing act is
 * `unknown`, its outcome uncertain (`effect: "ambiguous"`), and every other act
 * is `failed` having done nothing (`effect: "unacted"`). Which acts commit is
 * what Core said on the command (`ClientGatewayActionCommand.lasting`): a
 * lasting act's is `unknown` whatever the result states, and one that cannot
 * last is a failure that did nothing. On a command that said neither, it is the
 * domain's fact, taken from the result's `failure.effect`: only a record
 * stating `unacted` makes it a failure, and a result that states nothing is
 * held uncertain. A client built earlier sends `unknown` or `failed`
 * with `payload.status: "interrupted"`, which Core still accepts and records as
 * interrupted.
 */
export const CLIENT_GATEWAY_REPORTED_ACTION_STATUSES = Object.freeze(["succeeded", "failed", "timed_out", "cancelled", "unknown", "interrupted", "person_needed"] as const);
export type ClientGatewayReportedActionStatus = (typeof CLIENT_GATEWAY_REPORTED_ACTION_STATUSES)[number];
