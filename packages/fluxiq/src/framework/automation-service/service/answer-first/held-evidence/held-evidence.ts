// What attempts hold for a judge, per service, and who owns it (t1131 finding 10): the trail of what an attempt did
// (`../trail/held.ts`), the page as it stood before its acts (`../witnesses/before-readings.ts`), and the trail entries its
// acts landed with (`../witnesses/carried-evidence.ts`). Raw page text is in all three.
//
// - **While an attempt goes on in this process it owns them**, in memory, so any number may go on at once.
// - **Once its work here is over** (`../interrupted/live-attempts.ts`, `release`: it ended, it waits for a person, its place
//   was given back), they leave memory: they are sealed on disk under a key only this process has (`./sealed-files.ts`), and
//   the attempt carried on, or the task's next attempt, reads them back. So a task nobody resumes holds no memory. A Core
//   that restarted holds none, as before: page text is never written where another process can read it.
// - **They end with what could ask for them.** The trail, when its attempt achieves its task (nothing carries that on). All
//   three then, where the task's memory says no later attempt carries an act of it (`../task-memory/hands-on.ts`, B-5):
//   the before reading and what its acts landed with are read by the attempt that carries those acts, and by no other.
//   All three, too, when the task's memory no longer names the attempt: a later attempt is its last, and the acts it
//   keeps are another's (`../task-memory/named-attempts.ts`); or the task is forgotten; or the process ends.
// - **What goes beside a value and is no text** (a trail's source owner, `../trail/held.ts`) stays in memory by the
//   attempt's id while the value is put away, and ends with it (`./evidence-shelf.ts`).
//
// What could not be written stays in memory and is tried again as the next attempt's work ends.

import { automationStudioAnswerFirstLiveAttemptsOf } from "../interrupted/live-attempts.ts";
import { AutomationStudioAnswerFirstEvidenceShelf } from "./evidence-shelf.ts";
import { AutomationStudioAnswerFirstSealedFiles } from "./sealed-files.ts";

type Kind = "trail" | "before" | "act_evidence";
type AnyShelf = Pick<AutomationStudioAnswerFirstEvidenceShelf<unknown>, "left" | "ended" | "overWhenLeft" | "inMemory">;
/** What a task's memory says of an attempt as a write left it: whether a later attempt would read what it holds, or nothing where the task knows no such attempt. */
type HandsOn = (attemptId: string) => boolean | undefined;

export class AutomationStudioAnswerFirstHeldEvidence {
  private static readonly services = new WeakMap<object, AutomationStudioAnswerFirstHeldEvidence>();

  private readonly files = new AutomationStudioAnswerFirstSealedFiles();
  private readonly shelves = new Map<Kind, AnyShelf>();
  private readonly unwritten = new Set<string>();
  private readonly settling = new Set<Promise<void>>();
  /** The attempts that achieved their task and whose work here still goes on, until it is over: of each, whether its task's memory has said that no later attempt reads what it holds. */
  private readonly achievedAtWork = new Map<string, boolean>();
  private readonly isLive: (attemptId: string) => boolean;

  private constructor(owner: object) {
    const live = automationStudioAnswerFirstLiveAttemptsOf(owner);
    this.isLive = live.has;
    live.whenReleased((attemptId) => this.left(attemptId));
  }

  /** The service's, made on first ask. */
  static of(owner: object): AutomationStudioAnswerFirstHeldEvidence {
    const known = this.services.get(owner);
    if (known) return known;
    const made = new AutomationStudioAnswerFirstHeldEvidence(owner);
    this.services.set(owner, made);
    return made;
  }

  /** The service's shelf of one kind, which its own module makes once. */
  shelf<T>(kind: Kind, form: ConstructorParameters<typeof AutomationStudioAnswerFirstEvidenceShelf<T>>[2]): AutomationStudioAnswerFirstEvidenceShelf<T> {
    const made = new AutomationStudioAnswerFirstEvidenceShelf<T>(kind, this.files, form);
    this.shelves.set(kind, made);
    return made;
  }

  /** How many values of each kind are in memory now. */
  inMemory(): Partial<Record<Kind, number>> {
    return Object.fromEntries([...this.shelves].map(([kind, shelf]) => [kind, shelf.inMemory]));
  }

  /**
   * The attempt achieved its task: nothing carries it on, so its trail ends with its work here. So does the rest of what it
   * holds, where its task's memory says by then that no later attempt carries an act of it (`taskWritten`).
   */
  achieved(attemptId: string): void {
    const live = this.isLive(attemptId);
    if (live && !this.achievedAtWork.has(attemptId)) this.achievedAtWork.set(attemptId, false);
    const trail = this.shelves.get("trail");
    if (!trail) return;
    if (live) trail.overWhenLeft(attemptId);
    else this.settle(trail.ended(attemptId));
  }

  /** A task's memory was written: what it says now of each attempt that achieved its task and is still at work stands until its next write. */
  taskWritten(handsOn: HandsOn): void {
    for (const attemptId of this.achievedAtWork.keys()) {
      const read = handsOn(attemptId);
      if (read !== undefined) this.achievedAtWork.set(attemptId, !read);
    }
  }

  /**
   * Their task no longer names these attempts: all they hold ends. One still going on keeps its own, since its task may come to
   * name it again; with `evenGoingOn` (it tried nothing, and was taken back) what it holds ends with its work.
   */
  ended(attemptIds: readonly string[], evenGoingOn = false): void {
    for (const attemptId of attemptIds) {
      if (this.isLive(attemptId)) {
        if (evenGoingOn) for (const shelf of this.shelves.values()) shelf.overWhenLeft(attemptId);
        continue;
      }
      this.unwritten.delete(attemptId);
      for (const shelf of this.shelves.values()) this.settle(shelf.ended(attemptId));
    }
  }

  /** Everything asked so far has been put away or removed. */
  async settled(): Promise<void> {
    while (this.settling.size > 0) await Promise.all([...this.settling]);
  }

  private left(attemptId: string): void {
    // It achieved its task, and no later attempt reads what it holds: nothing can ask for any of it again.
    if (this.achievedAtWork.get(attemptId) === true) for (const shelf of this.shelves.values()) shelf.overWhenLeft(attemptId);
    this.achievedAtWork.delete(attemptId);
    for (const each of [...this.unwritten, attemptId]) {
      if (this.isLive(each)) continue;
      this.unwritten.delete(each);
      for (const shelf of this.shelves.values()) this.settle(shelf.left(each), () => { this.unwritten.add(each); });
    }
  }

  private settle(work: Promise<void>, failed?: () => void): void {
    const settled: Promise<void> = work
      .catch(/* best-effort: what could not be put away stays in memory, and a file not removed is sealed and goes with the process (header) */ () => failed?.())
      .finally(() => this.settling.delete(settled));
    this.settling.add(settled);
  }
}
