import type { PanelFluxNodeClient } from "./panel-client";

/** One event of a run, as the SDK yields it. */
export type PanelRunEvent = ReturnType<PanelFluxNodeClient["follow"]> extends AsyncGenerator<infer Event> ? Event : never;

/** A run's state, as the SDK reads it. */
export type PanelRunState = Awaited<ReturnType<PanelFluxNodeClient["getRun"]>>;

/** How a run ended: its result. */
export type PanelRunResult = NonNullable<PanelRunState["result"]>;

/** The moment a run needs a person: a question to answer or something only they can do. */
export type PanelPersonNeeded = Extract<PanelRunEvent, { type: "person_needed" }>;

/** What a person answers to a `person_needed` moment. */
export type PanelPersonAnswer = "done" | "declined";
