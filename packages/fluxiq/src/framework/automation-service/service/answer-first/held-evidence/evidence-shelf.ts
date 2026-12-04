import { automationStudioLlmStepLogNote } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstSealedFiles } from "./sealed-files.ts";

/**
 * How one kind is written as text, and read back. `beside` gives what goes with a value that no text can hold (an object
 * known by which object it is): the shelf keeps it in memory by the value's attempt while the value is put away, and
 * hands it back to `read`.
 */
type Form<T> = { written(value: T): string; read(text: string, beside: unknown): T; beside?(value: T): unknown };
type Entry<T> = { value: T; over?: boolean };

/** One kind of what attempts hold (`./held-evidence.ts`): in memory while the attempt that holds it goes on, sealed on disk after. */
export class AutomationStudioAnswerFirstEvidenceShelf<T> {
  private readonly here = new Map<string, Entry<T>>();
  /** What goes beside the values put away (`Form.beside`), each until its value is put away again or ends. */
  private readonly aside = new Map<string, unknown>();

  constructor(private readonly kind: string, private readonly files: AutomationStudioAnswerFirstSealedFiles, private readonly form: Form<T>) {}

  /** How many values are in memory now. */
  get inMemory(): number { return this.here.size; }

  /** Holds `value` for `attemptId`, in place of what it held. */
  hold(attemptId: string, value: T): void {
    this.here.set(attemptId, { value });
  }

  /**
   * What `attemptId` holds, or none. What was put away is read back each time it is asked, and held again only by `hold`.
   * What was put away and can no longer be read is none too, and the run's step log says so each time it is asked for.
   */
  get(attemptId: string): T | undefined {
    const entry = this.here.get(attemptId);
    if (entry) return entry.value;
    const text = this.files.read(this.name(attemptId));
    if (text !== undefined) return this.form.read(text, this.aside.get(attemptId));
    if (this.files.lost(this.name(attemptId))) automationStudioLlmStepLogNote(`What an attempt held for its judge (${this.kind}) was put away while it waited, and its file is no longer there or can no longer be opened, so it is not held.`);
    return undefined;
  }

  /** Whether what `attemptId` held was put away and can no longer be read: its file is gone, or does not open. */
  lost(attemptId: string): boolean {
    return !this.here.has(attemptId) && this.files.lost(this.name(attemptId));
  }

  /** The attempt's work in this process is over: what it held leaves memory for disk, or is dropped where nothing can ask for it again. */
  async left(attemptId: string): Promise<void> {
    const entry = this.here.get(attemptId);
    if (!entry) return;
    if (entry.over) {
      await this.ended(attemptId);
      return;
    }
    const beside = this.form.beside?.(entry.value);
    await this.files.write(this.name(attemptId), this.form.written(entry.value));
    // One taken up again while it was written is held by the attempt that goes on.
    if (this.here.get(attemptId) !== entry) return;
    this.here.delete(attemptId);
    if (beside === undefined) this.aside.delete(attemptId);
    else this.aside.set(attemptId, beside);
  }

  /** Nothing can ask for it again once its attempt's work is over. */
  overWhenLeft(attemptId: string): void {
    const entry = this.here.get(attemptId);
    if (entry) entry.over = true;
  }

  /** Nothing can ask for it again: it is dropped from memory and from disk. */
  async ended(attemptId: string): Promise<void> {
    this.here.delete(attemptId);
    this.aside.delete(attemptId);
    await this.files.remove(this.name(attemptId));
  }

  private name(attemptId: string): string { return JSON.stringify([this.kind, attemptId]); }
}
