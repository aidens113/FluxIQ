// The story of the work, as the chat tells it: every decision Core explains (a
// `thought` with its reason), every check and repair, every action's start and
// end, every run step, and the event that ends each unit. The relay's `recent`
// keeps only its last events of every kind, so a long build's first decisions
// fell out of it; this keeps the whole story of every unit of work it heard.
//
// Nothing here is trimmed or evicted by a count (t1131). The history belongs to
// whoever holds it (the extension's activity relay, for as long as its
// background worker runs), and goes when that owner does. What a person is
// shown of it, how many rows and which, is the chat's own choice: shortening
// what is shown never shortens what is kept.
//
// Left out: a pure status change (no `detail` and not final), a decision
// that has not been explained yet ("Deciding the next step", which has no
// text: the live line says it), and Core's own bookkeeping (`isInternalStep`).
// What the person asked the work (`request`) is kept, since the chat shows it
// as their message. Kept in the order the relay accepted them, which is Core's
// order within a session and arrival order across a Core restart, when
// sequences begin again.
//
// It does not touch the pacer or the overlay: the paced display is made from
// every event, kept or not, exactly as before.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { isInternalStep } from "./internal-step.ts";

export class UnitHistory {
  /** Every event that tells the story, in the order accepted. */
  private readonly kept: ClientGatewayActivity[] = [];

  /** Takes one accepted event. Returns whether it is part of the story. */
  accept(event: ClientGatewayActivity): boolean {
    if (!tellsTheStory(event)) return false;
    this.kept.push(event);
    return true;
  }

  /** The kept events of every unit, in the order they were accepted. */
  events(): ClientGatewayActivity[] {
    return [...this.kept];
  }
}

function tellsTheStory(event: ClientGatewayActivity): boolean {
  // What the person asked the work, in their own words: the chat shows it as their message.
  if (typeof event.request === "string" && event.request.trim() !== "") return true;
  const detail = event.detail;
  if (detail === undefined) return event.final === true;
  if (isInternalStep(detail)) return false;
  if (detail.kind === "thought") return (detail.text?.trim() ?? "") !== "";
  return true;
}
