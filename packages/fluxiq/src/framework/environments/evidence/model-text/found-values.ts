import { environmentHeldValues, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import { environmentValueWords } from "./value-words.ts";

/** A value is held only when its letters and digits run to at least this many: a shorter one ("on", "3") would withhold most text it met. */
const SHORTEST_HELD = 3;

/**
 * The values met in records and views, kept apart by whether the model is shown
 * them, so text can be screened for the ones it is not (`held`).
 */
export class EnvironmentFoundValues {
  readonly #hidden = new Set<string | number>();
  readonly #shown = new Set<string>();
  #changes = 0;

  /** Grows each time a value is added, so a reader can keep what it made from these until they change. */
  get changes(): number {
    return this.#changes;
  }

  /** The words of every value the model is shown here. */
  get shownWords(): ReadonlySet<string> {
    return this.#shown;
  }

  /** A value the model is not shown: text, a number, a list of texts or a map of texts. A flag or a box of numbers says nothing held. */
  hide(value: unknown): void {
    if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) {
      if (!this.#hidden.has(value)) this.#changes += 1;
      this.#hidden.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) if (typeof item === "string") this.hide(item);
    } else if (typeof value === "object" && value !== null) {
      const inner = Object.values(value);
      if (inner.every((item) => typeof item === "number")) return;
      for (const item of inner) if (typeof item === "string") this.hide(item);
    }
  }

  /** A value the model is shown: its words, at any depth. */
  show(value: unknown): void {
    if (typeof value === "string" || typeof value === "number") {
      for (const word of environmentValueWords(String(value))) {
        if (!this.#shown.has(word)) this.#changes += 1;
        this.#shown.add(word);
      }
    } else if (typeof value === "object" && value !== null) {
      for (const item of Array.isArray(value) ? value : Object.values(value)) this.show(item);
    }
  }

  /**
   * The values text is screened for: each hidden value of at least three
   * letters or digits, unless every word of it is one the model is shown here
   * or in `alsoShown`, as "pay" is beside a control that reads "Pay".
   */
  held(alsoShown: readonly ReadonlySet<string>[]): EnvironmentHeldValues {
    const shownWord = (word: string): boolean => this.#shown.has(word) || alsoShown.some((words) => words.has(word));
    const kept: (string | number)[] = [];
    for (const value of this.#hidden) {
      const words = environmentValueWords(String(value));
      if (words.join("").length >= SHORTEST_HELD && !words.every(shownWord)) kept.push(value);
    }
    return environmentHeldValues(kept);
  }
}
