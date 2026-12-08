// A person-needed handler as the runtime holds it (I4). Shared across `runtime/handlers/`.
//
// The permission question stays with a person, by type first: a person-only check goes to
// `handle`, which may resolve it; a permission question goes to `relay`, whose outcome cannot be
// `resolved`. The chain also refuses a `resolved` that arrives anyway, and no code builds a grant.

import type { Need, NeedFinal, NeedHandlerRegistration, NeedKind } from "@fluxiq/contracts/fluxnode";

/** A need a handler may get past. */
export type AutomationStudioSolvableNeed = Need & { kind: Exclude<NeedKind, "permission"> };

/** A permission need, which a handler may only relay. */
export type AutomationStudioPermissionNeed = Need & { kind: "permission" };

/** A relayed need's last word: never `resolved`. */
export type AutomationStudioNeedRelayFinal = Extract<NeedFinal, { outcome: "declined" }>;

/** `handed_off`: someone outside has the need until `untilMs`; `final` is their answer. */
export type AutomationStudioNeedOutcome = NeedFinal | { outcome: "handed_off"; untilMs: number; reference?: string; final: Promise<NeedFinal> };

export type AutomationStudioNeedRelayOutcome =
  | AutomationStudioNeedRelayFinal
  | { outcome: "handed_off"; untilMs: number; reference?: string; final: Promise<AutomationStudioNeedRelayFinal> };

export type AutomationStudioNeedHandlerContext = {
  /** When this handler's turn ends, from its registration's `deadlineMs`. */
  deadlineAtMs: number;
  /** Aborted when the turn ends early: the person answered, the deadline passed, or the run stopped. */
  signal: AbortSignal;
  now(): number;
};

/** Why a handler is told to stop working on a need. */
export type AutomationStudioNeedCancelReason = "answered_elsewhere" | "deadline" | "cancelled";

export type AutomationStudioNeedHandler = {
  /** The registration's id: what records and a settled answer (`actorId: "handler:<id>"`) carry. */
  id: string;
  kinds: readonly NeedKind[];
  /** A person-only check. Absent: declined `not_for_me`. */
  handle?(need: AutomationStudioSolvableNeed, context: AutomationStudioNeedHandlerContext): Promise<AutomationStudioNeedOutcome>;
  /** A permission question, as a notification only. Absent: declined `not_for_me`. */
  relay?(need: AutomationStudioPermissionNeed, context: AutomationStudioNeedHandlerContext): Promise<AutomationStudioNeedRelayOutcome>;
  /** Told when the need was settled elsewhere, the turn's deadline passed, or the run was cancelled. */
  cancel?(needId: string, why: AutomationStudioNeedCancelReason): void | Promise<void>;
};

/** Turns one registration into a handler; `undefined` when this factory does not serve its `use`. */
export type AutomationStudioNeedHandlerFactory = (id: string, registration: Exclude<NeedHandlerRegistration, { use: "off" }>) => AutomationStudioNeedHandler | undefined;
