// The act record's writes (`./record.ts`): one at a time, in the order asked, each the whole record.

import type { AutomationStudioAttemptActRecordData } from "./contracts.ts";

/**
 * Written one at a time, in the order asked; each holds the whole record as it stands when that write begins, so one
 * asked while another is under way takes every change made until then, and no more than one ever waits. A record of
 * no act yet is not written: nothing is carried from one.
 */
export class AutomationStudioAttemptActRecordWrites {
  readonly #persist: ((data: AutomationStudioAttemptActRecordData) => Promise<void>) | undefined;
  readonly #data: () => AutomationStudioAttemptActRecordData;
  readonly #empty: () => boolean;
  #writing: Promise<void> = Promise.resolve();
  /** The write asked and not begun, which takes every change made until it begins. */
  #waiting: Promise<boolean> | undefined;
  #failure: { error: unknown; revision: number } | undefined;
  #revision = 0;

  /** `data` is the record as it stands; `empty`, whether it holds no act yet. */
  constructor(persist: ((data: AutomationStudioAttemptActRecordData) => Promise<void>) | undefined, data: () => AutomationStudioAttemptActRecordData, empty: () => boolean) {
    this.#persist = persist;
    this.#data = data;
    this.#empty = empty;
  }

  /** Asks for a write of the record as it will stand. Resolves when a write that holds this change is done, with whether it was. */
  changed(): Promise<boolean> {
    const persist = this.#persist;
    if (!persist || (this.#empty() && this.#revision === 0)) return Promise.resolve(true);
    if (this.#waiting) return this.#waiting;
    const revision = ++this.#revision;
    const written = this.#writing.then(async () => {
      this.#waiting = undefined;
      try {
        await persist(this.#data());
        // Writes are serial and each replaces the whole record. Only this commit, never an earlier completion, repairs an older gap.
        if (this.#failure && this.#failure.revision <= revision) this.#failure = undefined;
        return true;
      } catch (error) {
        this.#failure ??= { error, revision };
        return false;
      }
    });
    this.#waiting = written;
    this.#writing = written.then(() => undefined);
    return written;
  }

  /** Waits for every write asked so far; throws an unsuperseded failure. A later committed whole snapshot repairs it. */
  async flushed(): Promise<void> {
    await this.#writing;
    if (this.#failure) throw this.#failure.error;
  }
}
