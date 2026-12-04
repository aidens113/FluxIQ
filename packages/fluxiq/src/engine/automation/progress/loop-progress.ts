import type { JsonValue } from "../../../core/index.ts";
import { AUTOMATION_STUDIO_MAX_UNSEEN_PASSES } from "./max-unseen-passes.ts";
import { automationStudioStoredRowDigest } from "./stored-row-digest.ts";

/** What one step of a pass showed: the rows it stored, and the states seen before and after it. */
export type AutomationStudioPassStep = {
  rows?: readonly JsonValue[] | undefined;
  before?: string | undefined;
  after?: string | undefined;
  /** The step said it left everything as it was, though no state was digested. */
  unchanged?: boolean | undefined;
};

/**
 * One loop's progress, kept for as long as its run or its test lasts and across
 * every time the loop is entered again: the digests of the rows its passes
 * stored and of the states they were in, never the rows or states themselves.
 * Each step is weighed once, as it settles, so a pass costs what it did and not
 * what the passes before it did.
 *
 * A step progresses when it stored a row the loop had not stored, or was in a
 * state the loop had not been in; the state the loop began in is where it
 * already was. A row is its own fields (`./stored-row-digest.ts`), so one read
 * again with what a read mints afresh is a row the loop has stored. A pass none of whose steps progressed made no progress, whether
 * it left everything as it was, came back to a state of an earlier pass, or
 * showed nothing at all.
 */
export class AutomationStudioLoopProgress {
  private readonly rows = new Set<string>();
  private readonly states = new Set<string>();
  private open = false;
  private moved = false;
  private seen = false;
  private still = 0;
  private unseen = 0;
  private earned = true;

  /** Begins a pass. */
  begin(): void {
    this.open = true;
    this.moved = false;
    this.seen = false;
  }

  /** One settled step of the pass; whether it progressed. */
  step(step: AutomationStudioPassStep): boolean {
    let progressed = false;
    for (const row of step.rows ?? []) {
      if (added(this.rows, automationStudioStoredRowDigest(row))) progressed = true;
    }
    if (step.unchanged) this.seen = true;
    if (step.before !== undefined) {
      this.seen = true;
      const began = this.states.size === 0;
      if (added(this.states, step.before) && !began) progressed = true;
    }
    if (step.after !== undefined) {
      this.seen = true;
      if (added(this.states, step.after)) progressed = true;
    }
    if (progressed) this.moved = true;
    return progressed;
  }

  /**
   * Ends the pass under way, when one is, and answers how many in a row made no
   * progress. `bounded` is a loop its author gave a number of passes: one of
   * those in which no state was seen is no progress but is not counted either,
   * since its author's number ends it, for as many of them as
   * `AUTOMATION_STUDIO_MAX_UNSEEN_PASSES`.
   */
  end(bounded: boolean): number {
    if (!this.open) return this.still;
    this.open = false;
    const asked = bounded && !this.seen && !this.moved && this.unseen < AUTOMATION_STUDIO_MAX_UNSEEN_PASSES;
    if (asked) this.unseen += 1;
    this.earned = this.moved || asked;
    if (this.moved) this.still = 0;
    else if (!asked) this.still += 1;
    return this.still;
  }

  /** Whether the pass that last ended earned the next one its steps, or none has begun yet. */
  earnedNext(): boolean {
    return this.earned;
  }
}

function added(seen: Set<string>, digest: string): boolean {
  if (seen.has(digest)) return false;
  seen.add(digest);
  return true;
}
