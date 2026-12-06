import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<(result: unknown) => void>();

/** Writes partial tool-step artifacts (such as `person_needed` before waiting) into the active step folder. */
export const automationStudioLlmStepLogCheckpoint = {
  within<T>(checkpoint: (result: unknown) => void, run: () => Promise<T>): Promise<T> {
    return storage.run(checkpoint, run);
  },
  write(result: unknown): void {
    storage.getStore()?.(result);
  }
};
