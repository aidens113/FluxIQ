// The story of the work, as the chat tells it: every decision Core explains (a
// `thought` with its reason), every check and repair, every action's start and
// end, every run step, and the event that ends each unit. The relay's `recent`
// keeps only its last events of every kind, so a long build's first decisions
// fell out of it; this keeps the whole story of the work being shown.
//
// No count trims or evicts any of it (t1131). Each unit of work owns its own
// story, and it ends with the unit's work: once a unit is finished, Core's
// conversation holds what it came to (its turns, its answer and its record), and
// what is kept of it here is released as soon as newer work takes its place in
// the same thread. Until then it is the work that thread shows, and all of it is
// here, a chat opened after it ended included. A thread is a conversation; work
// that speaks through none shares one thread per automation, or per project.
//
// Work goes on in a thread until every unit of it has sent its final event, so
// the units of one build never release each other: a builder that ended stays
// beside the supervisor still working. A unit Core never ended (its process
// restarted, told by the sequence beginning again) counts as finished until it is heard again.
//
// Left out: a pure status change (no `detail` and not final), a decision
// that has not been explained yet ("Deciding the next step", which has no
// text: the live line says it), and Core's own bookkeeping (`isInternalStep`).
// What the person asked the work (`request`) is kept, since the chat shows it
// as their message. Kept in the order the relay accepted them, which is Core's
// order within a session and arrival order across a Core restart, when
// sequences begin again.
//
// Every kept event has its own number, counted up and never used again, so a
// holder that tells others what changed says only what came after the last
// number it told (`after`).
//
// It does not touch the pacer or the overlay: the paced display is made from
// every event, kept or not, exactly as before.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { isInternalStep } from "./internal-step.ts";

/** One kept event and its number. */
export type UnitHistoryRow = { order: number; event: ClientGatewayActivity };

/** Whether an event was kept, and the units whose stories it released. */
export type UnitHistoryAccepted = { kept: boolean; released: string[] };

/** `ended`: it sent its final event. `lost`: the Core process that told it is gone, and the one after has not told it. */
type Unit = { thread: string; ended: boolean; lost: boolean };

export class UnitHistory {
  /** Every event that tells the story, in the order accepted. */
  private rows: UnitHistoryRow[] = [];
  private order = 0;
  /** Every unit heard whose story is not released, and its thread. */
  private readonly units = new Map<string, Unit>();
  /** The units of each thread. */
  private readonly threads = new Map<string, Set<string>>();
  private lastSequence = Number.NEGATIVE_INFINITY;

  /** Takes one accepted event. Answers whether it is part of the story, and which units ended here. */
  accept(event: ClientGatewayActivity): UnitHistoryAccepted {
    if (event.sequence < this.lastSequence) for (const unit of this.units.values()) unit.lost = true;
    this.lastSequence = event.sequence;
    const released = this.place(event);
    const kept = tellsTheStory(event);
    if (kept) {
      this.order += 1;
      this.rows.push({ order: this.order, event });
    }
    return { kept, released };
  }

  /** The kept events of every unit not released, in the order they were accepted. */
  events(): ClientGatewayActivity[] {
    return this.rows.map((row) => row.event);
  }

  /** The kept events numbered past `order`, oldest first. */
  after(order: number): UnitHistoryRow[] {
    let low = 0;
    let high = this.rows.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.rows[middle]!.order <= order) low = middle + 1;
      else high = middle;
    }
    return this.rows.slice(low);
  }

  /** Puts the event's unit in its thread. New work in a thread where none goes on releases what that thread held. */
  private place(event: ClientGatewayActivity): string[] {
    const known = this.units.get(event.activityId);
    const thread = threadOf(event);
    // A unit says its conversation when it first speaks through one: from then on that is its thread.
    const moves = known === undefined || (known.thread !== thread && event.conversationId !== undefined);
    let released: string[] = [];
    if (moves) {
      if (known) this.leave(event.activityId, known.thread);
      released = this.releaseFinished(thread);
      const held = this.threads.get(thread) ?? new Set<string>();
      held.add(event.activityId);
      this.threads.set(thread, held);
    }
    // A row that comes after the final one does not take a finished unit up again.
    this.units.set(event.activityId, { thread: moves ? thread : known!.thread, ended: event.final === true || known?.ended === true, lost: false });
    return released;
  }

  private releaseFinished(thread: string): string[] {
    const held = this.threads.get(thread);
    if (held === undefined || [...held].some((unit) => !isOver(this.units.get(unit)))) return [];
    for (const unit of held) this.units.delete(unit);
    this.threads.delete(thread);
    this.rows = this.rows.filter((row) => !held.has(row.event.activityId));
    return [...held];
  }

  private leave(activityId: string, thread: string): void {
    const held = this.threads.get(thread);
    held?.delete(activityId);
    if (held?.size === 0) this.threads.delete(thread);
  }
}

function isOver(unit: Unit | undefined): boolean {
  return unit === undefined || unit.ended || unit.lost;
}

/** The thread an event's unit is shown in: its conversation, else its automation, else its project. */
function threadOf(event: ClientGatewayActivity): string {
  if (event.conversationId !== undefined) return JSON.stringify(["conversation", event.conversationId]);
  return JSON.stringify(["project", event.subject.projectId ?? null, event.subject.flowId ?? null]);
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
