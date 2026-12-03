import type { JsonValue } from "../../../../core/index.ts";
import { AutomationStudioDomainBuildStateRefusal, type AutomationStudioDomainBuildState, type AutomationStudioDomainBuildStateBuild } from "../../../../runtime/flow-authoring/domain-build-state/index.ts";

/** The key a run's copy is kept under, in each build that ran it. */
const KEY = "environment.run-views";

/** Where Core's build state comes from: asked when first needed, since the environment's domain is registered after its runs are made. */
export type EnvironmentRunStoreSource = () => AutomationStudioDomainBuildState | undefined;

/** A write of a run's copy that failed: its build, and the code it failed with, never its message. */
export type EnvironmentRunStoreFailure = { build: AutomationStudioDomainBuildStateBuild; reason: string };

type Queue = { next: (() => Promise<unknown>) | undefined; running: Promise<void> | undefined };

/**
 * A run's copy in Core's durable build state (`automationStudioDomainBuildState`),
 * one value per build, which Core removes when the build ends.
 *
 * **Ordered and coalesced.** Writes of one build go out one at a time in the
 * order they were made, and one queued behind a running one is replaced by a
 * newer one: what reaches the store last is the run as it last stood. A value
 * is encoded when it goes out, not when it is queued. A read waits for the
 * build's writes still going out, so it never sees the store behind this
 * process.
 *
 * **A failed write removes the copy.** The run in this process stays the
 * authority while the process lives, so a write that fails leaves it answering
 * as before. A copy older than what the model has since been shown would let
 * a restarted host give an id the model holds to another node, so the build's
 * copy is removed instead: a restarted host then holds nothing for the run and
 * refuses the ids it was shown, never moving one to another node. The failure
 * is kept as its code until `settled` or `settledOf` hands it over, or its build
 * ends (`ended`).
 */
export class EnvironmentRunStore {
  private readonly queues = new Map<string, Queue>();
  private failed: EnvironmentRunStoreFailure[] = [];

  constructor(private readonly source: EnvironmentRunStoreSource) {}

  /**
   * The build's copy, or nothing when none is stored. A copy Core refuses to read
   * is none, and the refusal is kept as a failure; a store that fails to read is
   * the caller's failure.
   */
  async read(build: AutomationStudioDomainBuildStateBuild): Promise<JsonValue | undefined> {
    const store = this.source();
    if (store === undefined) return undefined;
    await this.queues.get(slotOf(build))?.running;
    try {
      return await store.get(build, KEY);
    } catch (error) {
      if (!(error instanceof AutomationStudioDomainBuildStateRefusal)) throw error;
      this.failed.push({ build, reason: reasonOf(error) });
      return undefined;
    }
  }

  /** Queues the build's copy to be stored as `encode` gives it when the write goes out; nothing is written when it gives nothing. */
  write(build: AutomationStudioDomainBuildStateBuild, encode: () => JsonValue | undefined): void {
    this.enqueue(build, async (store) => {
      try {
        const value = encode();
        if (value !== undefined) await store.put(build, KEY, value);
      } catch (error) {
        this.failed.push({ build, reason: reasonOf(error) });
        await store.drop(build, KEY);
      }
    });
  }

  /** Queues the build's copy to be removed. */
  drop(build: AutomationStudioDomainBuildStateBuild): void {
    this.enqueue(build, (store) => store.drop(build, KEY));
  }

  /** Resolves once every queued write has gone out, with each that failed since it was last asked (its build and code); never rejects. */
  async settled(): Promise<EnvironmentRunStoreFailure[]> {
    while (true) {
      const running = [...this.queues.values()].flatMap((queue) => (queue.running === undefined ? [] : [queue.running]));
      if (running.length === 0) return this.failed.splice(0);
      await Promise.all(running);
    }
  }

  /** The same for one build's writes alone. */
  async settledOf(build: AutomationStudioDomainBuildStateBuild): Promise<EnvironmentRunStoreFailure[]> {
    const slot = slotOf(build);
    await this.queues.get(slot)?.running;
    const own = this.failed.filter((failure) => slotOf(failure.build) === slot);
    this.failed = this.failed.filter((failure) => slotOf(failure.build) !== slot);
    return own;
  }

  /** The build has ended: a write not yet out is let go, one going out is waited for, and the failures nobody took go. */
  async ended(build: AutomationStudioDomainBuildStateBuild): Promise<void> {
    const queue = this.queues.get(slotOf(build));
    if (queue !== undefined) queue.next = undefined;
    await this.settledOf(build);
  }

  private enqueue(build: AutomationStudioDomainBuildStateBuild, step: (store: AutomationStudioDomainBuildState) => Promise<unknown>): void {
    const store = this.source();
    if (store === undefined) return;
    const slot = slotOf(build);
    const queue = this.queues.get(slot) ?? { next: undefined, running: undefined };
    this.queues.set(slot, queue);
    queue.next = () => step(store);
    if (queue.running !== undefined) return;
    queue.running = (async () => {
      while (queue.next !== undefined) {
        const next = queue.next;
        queue.next = undefined;
        try {
          await next();
        } catch (error) {
          // Removing the copy failed too: the store is down, and the run in this process stays the authority.
          this.failed.push({ build, reason: reasonOf(error) });
        }
      }
      queue.running = undefined;
      if (this.queues.get(slot) === queue) this.queues.delete(slot);
    })();
  }
}

function slotOf(build: AutomationStudioDomainBuildStateBuild): string {
  return JSON.stringify([build.projectId, build.flowId, build.buildId]);
}

/** A failure's code, never its message: values are opaque, and a message may quote one. */
function reasonOf(error: unknown): string {
  const code = error !== null && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;
  return typeof code === "string" ? code : "environment.run_views.store_failed";
}
