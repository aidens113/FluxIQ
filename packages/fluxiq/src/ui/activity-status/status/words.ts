// The sentences of the live status (`ClientGatewayActivityStatus`): what FluxIQ
// is waiting on, in a person's plain words. Core's own `status.text` follows
// after ": " when it has specifics ("Trying again: the target changed before the
// action"). A kind this module does not know has no sentence, so it is ignored.

import type { ClientGatewayActivityStatus } from "@fluxiq/contracts/client-gateway";

const THINKING: Readonly<Record<string, string>> = Object.freeze({
  next_step: "Thinking about the next step",
  result_check: "Checking the result",
  diagnosis: "Working out what went wrong",
  repair: "Working out how to fix it",
  plan_check: "Checking the proposed Flow"
});

const KINDS: Readonly<Record<string, string>> = Object.freeze({
  humanness: "Pausing like a person would (humanness setting)",
  page_loading: "Waiting for loading to finish",
  site_pace: "Slowing down: the service asked FluxIQ to wait",
  retrying: "Trying again",
  model_service: "Waiting for the AI service to answer"
});

/**
 * The sentence for `status`, or null for a kind this client does not know
 * (and for `person`, whose words are the host's). `thinking` without a known
 * role reads as the next step.
 */
export function activityStatusWords(status: ClientGatewayActivityStatus): string | null {
  const base = status.kind === "thinking" ? THINKING[status.role ?? "next_step"] ?? THINKING.next_step : KINDS[status.kind];
  if (base === undefined) return null;
  const text = status.text?.trim().replace(/[.\s]+$/u, "") ?? "";
  if (text === "") return base;
  // Core's text may be the whole sentence, opening as the kind's own does ("Waiting for the new destination to load",
  // "Slowing down: ..."): said as it is, never after the kind's sentence a second time.
  const lead = base.split(":")[0]!;
  const firstWord = (words: string): string => words.split(/\s+/u)[0]!.toLowerCase();
  if (text.toLowerCase().startsWith(`${lead.toLowerCase()}:`) || firstWord(text) === firstWord(base)) return text;
  return `${lead}: ${text}`;
}
