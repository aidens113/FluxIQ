/**
 * The offline engine's row on the activity stream (a detail of kind `offline`).
 * Optional and additive: a client that does not know it reads the row by its title.
 * `outcome` is on an `ended` pass only; `note` is a sentence for the person.
 */
export type ClientGatewayActivityOffline = {
  phase?: "started" | "ended";
  scope?: "after_draft" | "tool";
  outcome?: { passed: number; failed: number; notCovered: number; verdict: string };
  note?: string;
};
