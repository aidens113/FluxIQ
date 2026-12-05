// The place one attempt holds among those its service is running (`./track.ts`), which its host may take back while the
// service goes on (t1131 H-3). `closing` is what the attempt hears: the service closing, as every attempt does, or this
// place given back alone. Either way it stops where it stands and leaves its row unended, to be carried on
// (`../attempt/run-attempt.ts`); only the reason differs (`./closed-error.ts`, `./parked-error.ts`).
//
// **A service that closes leaves its sessions to the next one's sweep; a place given back has nobody to sweep after it.**
// So what the attempt opened and left open is ended as it leaves (`whenParked`), once its whole build is over and before
// the place counts as free.

import { AsyncLocalStorage } from "node:async_hooks";
import { AutomationStudioTaskAttemptParked } from "./parked-error.ts";
import type { AutomationStudioTaskAttemptsHeld } from "./service-attempts.ts";

export class AutomationStudioTaskAttemptPlace {
  private static readonly frames = new AsyncLocalStorage<AutomationStudioTaskAttemptPlace>();
  private static readonly callerClosing = new AsyncLocalStorage<AbortSignal>();

  readonly closing = new AbortController();
  private readonly leaving: (() => Promise<void>)[] = [];
  private parked = false;
  private readonly onServiceClosing = (): void => this.closing.abort(this.service.closing.signal.reason);
  private readonly onCallerClosing = (): void => this.closing.abort(this.extraClosing?.reason);

  constructor(private readonly owner: object, private readonly service: AutomationStudioTaskAttemptsHeld, private readonly extraClosing?: AbortSignal | undefined) {
    service.closing.signal.addEventListener("abort", this.onServiceClosing, { once: true });
    extraClosing?.addEventListener("abort", this.onCallerClosing, { once: true });
  }

  /** Runs `work` with an additional host closing signal that stops attempts started inside it without closing the shared service. */
  static withClosing<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    return signal ? AutomationStudioTaskAttemptPlace.callerClosing.run(signal, work) : work();
  }

  /** The caller-scoped closing signal active for the current async context, if any. */
  static callerClosingSignal(): AbortSignal | undefined {
    return AutomationStudioTaskAttemptPlace.callerClosing.getStore();
  }

  /** The place of `owner`'s attempt this work is part of, inside one. */
  static of(owner: object): AutomationStudioTaskAttemptPlace | undefined {
    const place = AutomationStudioTaskAttemptPlace.frames.getStore();
    return place?.owner === owner ? place : undefined;
  }

  /** The service's attempts as this one reads them: its own closing signal, and the service's word for closed. */
  held(): AutomationStudioTaskAttemptsHeld {
    const { service, closing } = this;
    return { running: service.running, closing, get closed() { return service.closed; } };
  }

  /** Runs the attempt's whole build in this place, and leaves it. */
  async within<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await AutomationStudioTaskAttemptPlace.frames.run(this, work);
    } finally {
      await this.left();
    }
  }

  /** The host takes the place back: the attempt stops where it stands and parks. False where it has already been told to stop. */
  giveBack(): boolean {
    if (this.closing.signal.aborted) return false;
    this.parked = true;
    this.closing.abort(new AutomationStudioTaskAttemptParked());
    return true;
  }

  /** `end` is run as the attempt leaves, only where its place was given back (header). */
  whenParked(end: () => Promise<void>): void {
    this.leaving.push(end);
  }

  private async left(): Promise<void> {
    this.service.closing.signal.removeEventListener("abort", this.onServiceClosing);
    this.extraClosing?.removeEventListener("abort", this.onCallerClosing);
    if (!this.parked) return;
    // One that fails leaves its record as it stood; the attempt's own answer is not lost to it.
    for (const end of this.leaving.splice(0)) await end().catch(/* best-effort: a session not ended reads as it was left, and the attempt's row says it waits */ () => undefined);
  }
}
