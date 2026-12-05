// The FluxNode runs this Core holds (fluxnode-plan N9): live runs in memory, and every run's record written
// through to the run store (`./run-store/`, t1114 I-2), which `ready` reads back once, so a run, its
// idempotency key and its resume handle outlive the process where the store does. What the attempts stored
// (the Flows, the task's learned Flow, the datasets, and a pin, which its Flow keeps: `./pin/`) survives as
// it always did.
//
// - **Idempotency.** A key names one request in its caller's own slot (`./callers/key-slot.ts`): the same key
//   with the same request is the run it started; with another request it is refused.
// - **Resume.** A run that ended `budget_out` or `waiting_for_person`, or that a person stopped, has a handle;
//   continuing it is a new run with the same FluxNode, spec, inputs and options, so it finds what the first one
//   kept. A run read back from its record is continued from its registration, found again by name and hash; one
//   whose record withheld its secret inputs is continued once its resume gives them again (`./target-of.ts`).
// - **One run at a time per Flow.** An attempt holds its Flow while it builds, so a second run of the
//   same FluxNode spec waits for the first; runs of other Flows go at once.
// - **Whose it is.** A person reads, lists and resumes only their own runs (`./callers/`).
// - **Listing** is newest first, a page at a time; the cursor is the last run of the page.
// - **A program is told what is written.** Each write, once done, tells its run how many events it holds
//   (`persist`), and a program reading the run's events is told only those (`./events/event-stream.ts`).
// - **Closing is not a Stop.** The service closes with Core, and nobody asked its runs to stop: each attempt stops where
//   it stands and is kept, as a closing Core keeps it (`interruptAttempts`), before any run hears of it, and every run is
//   then interrupted (`FluxNodeRun.interrupt`), so each one waits for a person with its resume handle, as a run Core was
//   killed under does. A person's Stop that came first stays a Stop.

import { canonicalJson, type FluxNodeListRunsQuery, type FluxNodeListRunsResponse } from "@fluxiq/contracts/fluxnode";
import type { JsonValue } from "../../../../core/index.ts";
import { fluxNodeCallerOwnsRun, fluxNodeKeySlot, type FluxNodeRunOwner } from "./callers/index.ts";
import type { FluxNodeRun } from "./fluxnode-run.ts";
import type { FluxNodeCaller } from "./fluxnode-service.ts";
import type { FluxNodeRegistered } from "./pipeline/index.ts";
import { createMemoryFluxNodeRunStore, fluxNodeRunRecordOf, fluxNodeRunRestored, type FluxNodeRunRecord, type FluxNodeRunStore } from "./run-store/index.ts";

const RESUME_PREFIX = "resume.";
/** Why a run the closing service interrupted stopped, beside the words its result waits with. */
const CLOSING = "The FluxNode service is closing.";

/** What the registry keeps of a run beside the run: where its Flow lives and the key that started it. */
type Kept = { pipeline: boolean; home?: string | undefined; idempotency?: { slot: string; digest: string } | undefined };
/** A run held: `registered` is absent for a run read back from its record until a resume finds it again. */
type Held = { run: FluxNodeRun; registered?: FluxNodeRegistered | undefined; finished: Promise<void>; kept: Kept };

export class FluxNodeRunRegistry {
  private readonly runs = new Map<string, Held>();
  private readonly newestFirst: string[] = [];
  private readonly keys = new Map<string, { runId: string; digest: string }>();
  private readonly flowTails = new Map<string, Promise<void>>();
  /** Per Flow: how many runs saved a learned Flow, and the latest one's candidate, for an export. */
  private readonly learnedOn = new Map<string, { versions: number; candidateId: string; revision?: number | undefined; digest?: string | undefined }>();
  /** Per Flow: the judge-part digest of the latest run that a judge confirmed, so changed criteria are judged once even on a replay. */
  private readonly judgedOn = new Map<string, string>();
  private readonly admitting = new Set<Promise<unknown>>();
  private readonly saving = new Set<Promise<void>>();
  private readonly finalizationErrors = new Set<unknown>();
  private loaded: Promise<void> | undefined;
  private closed = false;
  private closing: Promise<void> | undefined;

  constructor(private readonly store: FluxNodeRunStore = createMemoryFluxNodeRunStore(), private readonly now: () => number = Date.now) {}

  get accepting(): boolean { return !this.closed; }

  /** Cleanup can fail without replacing a run's result; shutdown must still report that failure after draining. */
  finalizationFailed(error: unknown): void { this.finalizationErrors.add(error); }

  /** The stored runs, read back once before anything is asked of them. A store that cannot be read is tried again on the next ask. */
  async ready(): Promise<void> {
    this.loaded ??= this.store.load().then((records) => this.readBack(records)).catch((error: unknown) => {
      this.loaded = undefined;
      throw error;
    });
    await this.loaded;
  }

  /** Registers the whole accepted operation before it can create a run asynchronously. */
  track<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error("The FluxNode service is closing."));
    const pending = Promise.resolve().then(work);
    this.admitting.add(pending);
    void pending.finally(() => this.admitting.delete(pending)).catch(/* best-effort: the original operation is awaited by its caller; this only removes its tracking entry */ () => undefined);
    return pending;
  }

  /**
   * Stop admissions first, stop every attempt where it stands (`interruptAttempts`, at once, so an attempt hears it before
   * any of its waits is ended), interrupt every run (header), then await accepted registrations, controllers, leaves,
   * their owner cleanup and their records.
   */
  close(interruptAttempts?: () => Promise<void>): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    // Asked at once: the attempts' closing signal is aborted before this returns, and only then is any run interrupted.
    const attempts = (async () => await interruptAttempts?.())();
    this.interruptRuns();
    return this.closing = (async () => {
      const stopped = await Promise.allSettled([attempts]);
      const admitted = await Promise.allSettled([...this.admitting]);
      // An admission already accepted before close may have registered while
      // closing. No later admission is accepted; interrupt and drain those runs too.
      this.interruptRuns();
      const ended = await Promise.allSettled([...this.runs.values()].map((held) => held.finished));
      await Promise.allSettled([...this.saving]);
      const failures = [...stopped, ...admitted, ...ended].filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
      const errors = new Set([...this.finalizationErrors, ...failures.map((failure) => failure.reason)]);
      if (errors.size) throw new AggregateError([...errors], "Some FluxNode work could not finalize while closing.");
    })();
  }

  /** Interrupts every run, a pipeline's calls before the pipeline, so a call keeps Core's closing and never hears its pipeline's Stop. */
  private interruptRuns(): void {
    const held = [...this.runs.values()];
    for (const { run, kept } of held) if (!kept.pipeline) run.interrupt(CLOSING);
    for (const { run } of held) run.interrupt(CLOSING);
  }

  /** The run an idempotency key of `owner` started, when this request is the one it named; `conflict` when it named another. */
  keyed(owner: FluxNodeRunOwner, key: string | undefined, request: unknown): { runId: string } | "conflict" | undefined {
    if (key === undefined) return undefined;
    const held = this.keys.get(fluxNodeKeySlot(owner, key));
    if (!held) return undefined;
    return held.digest === digestOf(request) ? { runId: held.runId } : "conflict";
  }

  /** Holds `run` and starts `work` once its Flow is free. The key, when given, names this run from now on. Its record is written now and on every change. */
  add(run: FluxNodeRun, registered: FluxNodeRegistered, work: () => Promise<void>, key?: { key: string; request: unknown }, home?: string | undefined): void {
    if (this.closed) run.interrupt(CLOSING);
    const before = this.flowTails.get(registered.flowId) ?? Promise.resolve();
    const finished = before.then(work);
    this.flowTails.set(registered.flowId, finished.then(() => undefined, () => undefined));
    const idempotency = key ? { slot: fluxNodeKeySlot(run.owner, key.key), digest: digestOf(key.request) } : undefined;
    const held: Held = { run, registered, finished, kept: { pipeline: "pipeline" in registered, ...(home === undefined ? {} : { home }), ...(idempotency ? { idempotency } : {}) } };
    this.runs.set(run.runId, held);
    this.newestFirst.unshift(run.runId);
    if (idempotency) this.keys.set(idempotency.slot, { runId: run.runId, digest: idempotency.digest });
    this.persist(held);
    run.listen(() => this.persist(held));
  }

  get(runId: string): Held | undefined {
    return this.runs.get(runId);
  }

  /** The run `runId` names when `caller` may see it; a run another person started reads as none. */
  visible(caller: FluxNodeCaller, runId: string): Held | undefined {
    const held = this.runs.get(runId);
    return held && fluxNodeCallerOwnsRun(caller, held.run.owner) ? held : undefined;
  }

  /** The handle that continues `runId`. */
  resumeHandleOf(runId: string): string {
    return `${RESUME_PREFIX}${runId}`;
  }

  /** The run a resume handle continues, when it is one this Core gave, `caller` may see it, and it can be continued. */
  resumable(caller: FluxNodeCaller, handle: string): Held | undefined {
    if (!handle.startsWith(RESUME_PREFIX)) return undefined;
    const held = this.visible(caller, handle.slice(RESUME_PREFIX.length));
    const result = held?.run.result;
    if (!result) return undefined;
    return result.status === "budget_out" || result.status === "waiting_for_person" || (result.status === "stopped" && result.resumeHandle !== undefined) ? held : undefined;
  }

  /** The attempt segments this Core's runs of `attemptId` ran, oldest run first: a carried-on attempt's record names only its latest. */
  segmentsOf(attemptId: string): string[] {
    const runs = [...this.runs.values()].map((held) => held.run).filter((run) => run.result?.attemptId === attemptId && run.segmentRunId !== undefined);
    return runs.sort((one, other) => one.startedAt - other.startedAt).map((run) => run.segmentRunId!);
  }

  learned(flowId: string, candidate: { candidateId: string; revision?: number | undefined; digest?: string | undefined }): void {
    const before = this.learnedOn.get(flowId);
    if (before?.candidateId === candidate.candidateId) return;
    this.learnedOn.set(flowId, { versions: (before?.versions ?? 0) + 1, ...candidate });
  }

  learnedOf(flowId: string): { versions: number; candidateId: string; revision?: number | undefined; digest?: string | undefined } | undefined {
    return this.learnedOn.get(flowId);
  }

  judged(flowId: string, judgeDigest: string): void {
    this.judgedOn.set(flowId, judgeDigest);
  }

  judgedWith(flowId: string): string | undefined {
    return this.judgedOn.get(flowId);
  }

  /** The runs `caller` may see, newest first, a page at a time. */
  list(caller: FluxNodeCaller, query: FluxNodeListRunsQuery): FluxNodeListRunsResponse {
    const matching = this.newestFirst.map((runId) => this.runs.get(runId)!.run).filter((run) => {
      if (!fluxNodeCallerOwnsRun(caller, run.owner)) return false;
      const summary = run.summary();
      return (query.name === undefined || summary.name === query.name) && (query.state === undefined || summary.state === query.state) && (query.correlationId === undefined || summary.correlationId === query.correlationId);
    });
    const at = query.cursor === undefined ? -1 : matching.findIndex((run) => run.runId === query.cursor);
    // A cursor this Core did not give, or whose run no longer matches, ends the listing rather than starting it again.
    if (query.cursor !== undefined && at < 0) return { runs: [] };
    const from = at + 1;
    const page = matching.slice(from, from + query.limit);
    const more = from + page.length < matching.length;
    return { runs: page.map((run) => run.summary()), ...(more && page.length ? { nextCursor: page[page.length - 1]!.runId } : {}) };
  }

  /**
   * Writes the run's record, and once it is written tells the run how many of its events are on it, which is what its
   * readers are told (`FluxNodeRun.keptEventsAfter`). A write that fails is reported when the service closes; the run goes
   * on, and its readers hear those events once a later write holds them.
   */
  private persist(held: Held): void {
    const record = fluxNodeRunRecordOf(held.run, held.kept);
    // Its readers are told once it is written; a failed write goes to the one report below, and they wait for a later one.
    const saved = this.store.save(record).then(() => held.run.recorded(record.events.length));
    this.saving.add(saved);
    void saved.catch((error: unknown) => this.finalizationFailed(error)).finally(() => this.saving.delete(saved));
  }

  /** Puts stored runs back, newest first, each ended; one Core stopped under is ended now and written again. */
  private readBack(records: readonly FluxNodeRunRecord[]): void {
    for (const record of [...records].sort((one, other) => one.startedAt - other.startedAt)) {
      if (this.runs.has(record.runId)) continue;
      const run = fluxNodeRunRestored(record, this.resumeHandleOf(record.runId), this.now);
      const kept: Kept = { pipeline: record.pipeline, ...(record.home === undefined ? {} : { home: record.home }), ...(record.idempotency ? { idempotency: record.idempotency } : {}) };
      const held: Held = { run, finished: Promise.resolve(), kept };
      this.runs.set(record.runId, held);
      this.newestFirst.unshift(record.runId);
      if (record.idempotency && !this.keys.has(record.idempotency.slot)) this.keys.set(record.idempotency.slot, { runId: record.runId, digest: record.idempotency.digest });
      if (!record.result) this.persist(held);
    }
  }
}

function digestOf(request: unknown): string {
  return canonicalJson(JSON.parse(JSON.stringify(request ?? null)) as JsonValue);
}
