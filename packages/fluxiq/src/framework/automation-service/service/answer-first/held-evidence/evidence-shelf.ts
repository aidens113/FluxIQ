import type { AutomationStudioAnswerFirstSealedFiles } from "./sealed-files.ts";

/** How one kind is written as text, and read back. */
type Form<T> = { written(value: T): string; read(text: string): T };
type Entry<T> = { value: T; over?: boolean };

/** One kind of what attempts hold (`./held-evidence.ts`): in memory while the attempt that holds it goes on, sealed on disk after. */
export class AutomationStudioAnswerFirstEvidenceShelf<T> {
  private readonly here = new Map<string, Entry<T>>();

  constructor(private readonly kind: string, private readonly files: AutomationStudioAnswerFirstSealedFiles, private readonly form: Form<T>) {}

  /** How many values are in memory now. */
  get inMemory(): number { return this.here.size; }

  /** Holds `value` for `attemptId`, in place of what it held. */
  hold(attemptId: string, value: T): void {
    this.here.set(attemptId, { value });
  }

  /** What `attemptId` holds, or none. What was put away is read back each time it is asked, and held again only by `hold`. */
  get(attemptId: string): T | undefined {
    const entry = this.here.get(attemptId);
    if (entry) return entry.value;
    const text = this.files.read(this.name(attemptId));
    return text === undefined ? undefined : this.form.read(text);
  }

  /** The attempt's work in this process is over: what it held leaves memory for disk, or is dropped where nothing can ask for it again. */
  async left(attemptId: string): Promise<void> {
    const entry = this.here.get(attemptId);
    if (!entry) return;
    if (entry.over) {
      await this.ended(attemptId);
      return;
    }
    await this.files.write(this.name(attemptId), this.form.written(entry.value));
    // One taken up again while it was written is held by the attempt that goes on.
    if (this.here.get(attemptId) === entry) this.here.delete(attemptId);
  }

  /** Nothing can ask for it again once its attempt's work is over. */
  overWhenLeft(attemptId: string): void {
    const entry = this.here.get(attemptId);
    if (entry) entry.over = true;
  }

  /** Nothing can ask for it again: it is dropped from memory and from disk. */
  async ended(attemptId: string): Promise<void> {
    this.here.delete(attemptId);
    await this.files.remove(this.name(attemptId));
  }

  private name(attemptId: string): string { return JSON.stringify([this.kind, attemptId]); }
}
