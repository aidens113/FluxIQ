import type { NeedFinal } from "@fluxiq/contracts/fluxnode";

// The shapes of the in-process hand-off records: what opening one takes and gives back, and
// what checking and settling a callback against one answers.

/** What a hand-off is opened with. `secret` checks the callback's signature; it never leaves the process. */
export type HandOffOpenInput = { handlerId: string; needId: string; permission: boolean; secret: string; untilMs: number };

/** An opened hand-off: its id (the `Idempotency-Key`), the callback's single-use token, and the outside answer. */
export type HandOffOpened = { handOffId: string; token: string; final: Promise<NeedFinal> };

/** A callback's credentials checked against an open hand-off. */
export type HandOffAuthentication = { ok: true; permission: boolean } | { ok: false; why: "unknown" | "unauthorized" };

/** What settling an open hand-off did. */
export type HandOffSettlement = "settled" | "already_settled" | "conflict" | "gone";
