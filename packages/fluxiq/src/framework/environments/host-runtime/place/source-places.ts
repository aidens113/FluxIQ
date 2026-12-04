import { automationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import type { EnvironmentViewStore } from "../../views/index.ts";
import type { EnvironmentPlace } from "./place.ts";

type Kept = { place: EnvironmentPlace; at: number };

/**
 * Where each step of a run stood when it ran, for the re-run of a source step
 * to stand there again. A run's places last as long as the run: they are held
 * by the run's own frame, so nothing is counted or timed and one run never
 * reads another's. A run with no frame has its places kept for the client it
 * stood in, until that client leaves.
 */
export class EnvironmentSourcePlaces {
  readonly #runs = new WeakMap<object, Map<string, Kept>>();
  readonly #clients = new Map<string, Map<string, Kept>>();

  constructor(store: EnvironmentViewStore) {
    store.onLeft((sessionId) => {
      this.#clients.delete(sessionId);
    });
  }

  /** Remembers where an attempt stood before it acted. */
  keep(nodeId: string, attemptId: string, place: EnvironmentPlace, at: number): void {
    const run = automationStudioRunOverrides();
    const held = this.#held(place.sessionId) ?? new Map<string, Kept>();
    if (run === undefined) this.#clients.set(place.sessionId, held);
    else this.#runs.set(run, held);
    held.set(keyOf(nodeId, attemptId), { place, at });
  }

  /** Where that attempt stood, when it was kept no earlier than the attempt started: an older one is another run's. */
  of(nodeId: string, attemptId: string, startedAt: number, sessionId: string): EnvironmentPlace | undefined {
    const kept = this.#held(sessionId)?.get(keyOf(nodeId, attemptId));
    return kept !== undefined && kept.at >= startedAt ? kept.place : undefined;
  }

  #held(sessionId: string): Map<string, Kept> | undefined {
    const run = automationStudioRunOverrides();
    return run === undefined ? this.#clients.get(sessionId) : this.#runs.get(run);
  }
}

function keyOf(nodeId: string, attemptId: string): string {
  return JSON.stringify([nodeId, attemptId]);
}
