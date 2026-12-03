// What the tests of a failing model share: the ways a scripted model fails, and what a run that waits for its setup says.

import type { FluxNodeEventAnswer, FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { expect } from "vitest";
import { AutomationStudioLlmProviderError, type AutomationStudioLlmProviderErrorCode } from "../../../../../../runtime/models/failures/index.ts";
import { findLoansSpec } from "../library-lane.ts";
import type { SimulatedClock } from "./simulated-clock.ts";

export const TEN_MINUTES_MS = 600_000;
/** The whole schedule of the first 10 minutes: doubling from one second to the longest wait, and staying there. */
export const TEN_MINUTES_OF_WAITS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, ...Array<number>(9).fill(60_000)];
/** More than any run here may ask: a script this long never runs out before its Stop, and one that runs out stops by itself. */
export const MANY = 400;
export const passing = (event: FluxNodeRunEvent): FluxNodeEventAnswer | undefined => (event.type === "check_needed" ? { type: "check_answer", eventId: event.eventId, pass: true } : undefined);
export const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
/** A FluxNode only the judge can confirm. */
export const judged = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "always" } });

/** A model whose script is done, `times` times over: it throws a plain `Error`, as the scripted quick start does (t1136). */
export const scriptDone = (clock: () => SimulatedClock, times = MANY) => Array.from({ length: times }, () => (): never => {
  clock().asked();
  throw new Error("the scripted model was asked for more than its script");
});

/** A provider failure its adapter typed, `times` times over. */
export const providerFailing = (clock: () => SimulatedClock, code: AutomationStudioLlmProviderErrorCode, status?: number, times = MANY) => Array.from({ length: times }, () => (): never => {
  clock().asked();
  throw new AutomationStudioLlmProviderError(code, "refused", false, status);
});

/** Failures nothing but a person can put right, and what the run says of each. */
export const PERMANENT = [
  ["a rejected key (401)", "llm.provider_auth_failed", 401, /model key/iu],
  ["a missing key", "llm.provider_secret_unavailable", undefined, /model key/iu],
  ["an unknown model (404)", "llm.provider_http_error", 404, /which model/iu],
  ["a refused request shape (400)", "llm.provider_http_error", 400, /another model/iu]
] as const;

/** The run waits for the person, in plain words that name the cause: no code of Core's and none of the provider's. */
export function expectWaitsForSetup(result: { status: string; waitingReason?: string | undefined; waitingFor?: string | undefined; resumeHandle?: string | undefined }, words: RegExp): void {
  expect(result).toMatchObject({ status: "waiting_for_person", waitingReason: "setup", waitingFor: expect.stringMatching(words), resumeHandle: expect.any(String) });
  expect(result.waitingFor).not.toMatch(/llm\.|flow_bootstrap|provider_/u);
}
