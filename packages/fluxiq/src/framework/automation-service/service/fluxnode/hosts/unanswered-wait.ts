import { AutomationStudioHeldRunAllowance } from "../../../run-control/index.ts";

/**
 * How long a run has waited for a person while nobody got it past what it waits on, against what its host gives a held
 * run (t1131 H-3; `./held-allowance.ts`). A host that others wait for takes its place back once that is spent, as it
 * does for a run a person holds; a host that gives no allowance (a local one) waits as long as the program set.
 *
 * A wait nobody answered counts on into the next one, and so does one a program answered while what it waits on
 * stands. A person's answer, or getting past it, starts the count over.
 */
export class FluxNodeUnansweredWait {
  private spentMs = 0;
  private answered = false;

  /** What is left of the host's allowance as a question is about to be put; nothing where the host gives none. `standing` where the last answer left it where it was. */
  left(standing: boolean): { host: AutomationStudioHeldRunAllowance; ms: number } | undefined {
    if (this.answered && !standing) this.spentMs = 0;
    const host = AutomationStudioHeldRunAllowance.current();
    return host && { host, ms: Math.max(0, host.ms - this.spentMs) };
  }

  /** `ms` was waited: answered by a person, answered by a program, or by nobody. */
  waited(ms: number, by: "person" | "program" | undefined): void {
    this.answered = by !== undefined;
    this.spentMs = by === "person" ? 0 : this.spentMs + Math.max(0, ms);
  }
}
