// Holding each unit of work whole across reads, so its step messages stay in
// the chat after Core's snapshot has moved past them.
//
// Core's `get-activity` answers the hub's last 60 events for the project. A
// build makes far more than that, so a chat that drew only the latest snapshot
// lost its first steps while the build was still going. Every read is merged
// into what is already held, per unit of work (`activityId`), each event once
// by `activityId#sequence`.
//
// Only what can become a message, or says how a unit ended, is held: an event
// with a detail, apart from a decision still being made (a `thought` with no
// text), and a unit's final event. Every unit and every event of one is held: the
// session that calls this owns them and ends with the project (t1131 finding 16;
// the counts that dropped a build's first steps are gone). The result is oldest
// first, by Core's time and then its sequence.

import type { ConversationActivity, ConversationActivitySnapshot } from "./contracts";

/** The events already held plus a snapshot's, held per unit of work, oldest first. */
export function holdConversationActivity(held: readonly ConversationActivity[], snapshot: ConversationActivitySnapshot): ConversationActivity[] {
  const units = new Map<string, Map<number, ConversationActivity>>();
  for (const event of [...held, ...snapshot.recent, ...(snapshot.current ? [snapshot.current] : [])]) {
    if (!worthHolding(event)) continue;
    let unit = units.get(event.activityId);
    if (!unit) {
      unit = new Map();
      units.set(event.activityId, unit);
    }
    unit.set(event.sequence, event);
  }
  return [...units.values()].flatMap((unit) => [...unit.values()]).sort(compare);
}

function worthHolding(event: ConversationActivity): boolean {
  if (event.final === true || event.phase === "done" || event.phase === "failed") return true;
  const detail = event.detail;
  if (!detail) return false;
  return detail.kind !== "thought" || Boolean(detail.text?.trim());
}

function compare(left: ConversationActivity, right: ConversationActivity): number {
  return left.atMs - right.atMs || left.sequence - right.sequence;
}
