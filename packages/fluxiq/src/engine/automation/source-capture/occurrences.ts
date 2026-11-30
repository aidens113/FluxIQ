import { randomUUID } from "node:crypto";

const runs = new WeakMap<object, { id: string; sequence: bigint }>();

/** The existing canonical run holder spans every nested frame and whole-child retry. */
export const automationStudioSourceCaptureOccurrences = {
  next(owner: object): string {
    let run = runs.get(owner);
    if (!run) {
      run = { id: randomUUID(), sequence: 0n };
      runs.set(owner, run);
    }
    run.sequence += 1n;
    return run.id + "." + run.sequence;
  }
};
