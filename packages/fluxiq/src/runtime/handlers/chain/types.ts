// Shapes shared across the handler chain (`runtime/handlers/chain/`).

import type { NeedDeclineReason } from "@fluxiq/contracts/fluxnode";
import type { SettingLayer } from "@fluxiq/contracts/settings";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioNeedHandler } from "../types.ts";

/** Where a handler in the chain came from: the settings layer that registered it, or an in-process plugin. */
export type AutomationStudioNeedHandlerLevel = SettingLayer | "plugin";

/**
 * One handler in the order a need is offered to it. `handler` is absent when no factory serves
 * the registration's `use`: the need moves on past it, and the record says it was unavailable.
 */
export type AutomationStudioNeedChainEntry = {
  id: string;
  level: AutomationStudioNeedHandlerLevel;
  /** How long its turn lasts, from the registration's `deadlineMs` or the plugin's. */
  deadlineMs: number;
  handler: AutomationStudioNeedHandler | undefined;
};

/** One handler's turn at a need, as recorded. Never the ask's text or the handler's note. */
export type AutomationStudioNeedHandlerTrace = {
  id: string;
  level: AutomationStudioNeedHandlerLevel;
  outcome: "resolved" | "declined";
  reason: NeedDeclineReason | null;
  ms: number;
};

/** What ended the person's wait, as a handler whose turn it ends is told it. */
export type AutomationStudioNeedPersonEnd = "answered_elsewhere" | "deadline" | "cancelled";

/**
 * How a need ended: `answered` (by a handler or the person), `expired` (nobody answered before
 * the raiser's wait ran out), `cancelled` (the run stopped), `unreachable` (the person's wait
 * failed), `not_waited` (a permission question whose raiser did not wait for it).
 */
export type AutomationStudioNeedStatus = "answered" | "expired" | "cancelled" | "unreachable" | "not_waited";

/** Where one record per settled need goes. */
export type AutomationStudioNeedLog = (fields: JsonObject, summary: string) => void;

/** What a need says about its run that the ask does not carry. Every field is optional. */
export type AutomationStudioNeedContext = {
  runId?: string | null | undefined;
  fluxNodeRunId?: string | null | undefined;
  /** Where the run is, as the environment's client names it; never its content. */
  where?: (() => string | null) | undefined;
  /** A link to watch the run's environment live and act in it. */
  liveView?: (() => string | null) | undefined;
};
