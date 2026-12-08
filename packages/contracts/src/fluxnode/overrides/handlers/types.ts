// Person-needed handlers (I4): what a handler is told about a need, what it answers, and how one
// is registered. JSON only, so a FluxNode's overrides, the SDK, a paired client and a developer's
// own HTTP endpoint can all carry it. The runtime handler, which holds functions, is
// `packages/fluxiq/src/runtime/handlers/`.
//
// A need carries deliberately little: what the person is asked, the step's label, and for a
// permission question its own sentence and classes. Never environment content, typed values,
// tokens or the project's id.

/** The moments a handler may be offered. Every other question a run asks goes to the person alone. */
export type NeedKind = "person_check" | "sign_in" | "permission";

export type Need = {
  /** The ask's id: one key for the ask, any hand-off and every record. */
  needId: string;
  kind: NeedKind;
  /** The question as the person sees it. */
  text: string;
  /** The step that met the need, by its label, when the run has one. */
  step: { label: string | null };
  /** Where the run is, as the environment's client names it (a place name, never its content); null when unknown. */
  where: string | null;
  run: { runId: string | null; fluxNodeRunId: string | null };
  /**
   * A link where a person can watch the run's environment live and act in it (on a cloud run, its
   * live view), so whoever takes a handed-off need goes there rather than to a separate screen.
   * Null when the run has none.
   */
  liveView: string | null;
  /** When the raiser's own wait ends; null where it waits without a clock. */
  deadlineAtMs: number | null;
  /** Only for kind `permission`: the question's own sentence and the act classes it asks about. */
  permission: { sentence: string; consequences: string[] } | null;
};

/** Why a handler's turn ended without getting past the need. Every one moves the need on. */
export type NeedDeclineReason =
  | "not_for_me"
  | "unavailable"
  | "error"
  | "deadline"
  | "refused_by_guard"
  | "lost_reply"
  | "answered_elsewhere"
  | "cancelled"
  /** Told a person elsewhere; that person still answers in FluxIQ, so the chain moves on to them. */
  | "relayed";

/** A handler's last word on a need. `resolved` never answers a permission question. */
export type NeedFinal = { outcome: "resolved"; note?: string } | { outcome: "declined"; reason: NeedDeclineReason; note?: string };

/**
 * One handler as a settings layer registers it, by id in the `handlers` setting (merged by id, a
 * higher layer's entry replacing a lower one whole). `{ use: "off" }` drops a lower layer's entry.
 * The person is never an entry and cannot be removed.
 */
export type NeedHandlerRegistration =
  | {
      use: "http";
      kinds: NeedKind[];
      /** https; http only for a loopback address on a local engine. */
      url: string;
      /** The name of a stored secret that signs requests and checks callbacks; never the secret itself. */
      secretRef: string;
      /** How long this handler has before the need moves on. */
      deadlineMs: number;
      /** Lower first within one layer; ties by id. */
      order?: number;
    }
  | { use: "off" };
