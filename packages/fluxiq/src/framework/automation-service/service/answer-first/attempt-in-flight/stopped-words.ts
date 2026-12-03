// What the person is told where an attempt stopped and left its task to be carried on, by why it did: its service closed
// (`./close.ts`), or its host took its place back while it was held or waited for an
// answer (`./place.ts`).

import { AutomationStudioTaskAttemptParked } from "./parked-error.ts";

const CLOSED = { title: "Stopped while FluxIQ shuts down", text: "FluxIQ is shutting down, so this task stopped where it was. Everything it did is kept, and it can carry on from there once FluxIQ is back." } as const;
const PARKED = { title: "Set aside until you are ready", text: "This task was held, or waited for an answer from you, for a long time, so it was set aside and its place was given back. Everything it did is kept. Carry it on when you are ready, and it goes on from how things stand then." } as const;

/** `reason`: what the attempt's closing signal carries. */
export function automationStudioTaskAttemptStoppedWords(reason: unknown): { readonly title: string; readonly text: string } {
  return reason instanceof AutomationStudioTaskAttemptParked ? PARKED : CLOSED;
}
