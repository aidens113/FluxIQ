// One FluxNode run as the API sees it while it runs and after (fluxnode-plan N4-N9): the events it has
// told, numbered from 1 with `ended` last; the events that wait for the program's answer and the
// waits behind them; the program's Stop; and its result once it has one. Held in memory while the
// process lives, and written through to the run store (`./run-store/`), so a restarted Core reads it
// back as it ended.
//
// **A wait never outlives the run.** Stopping, or ending, settles every open wait with no answer, so a
// check or a person's question nobody answered can only send the attempt round again or park it.
//
// **A secret input never leaves it** (`format: "secret"`, `./secrets/`): every event it tells and the result
// it keeps show `[withheld]` wherever a secret's value would have been, whatever said it.
//
// **Whose it is** (`owner`, `./callers/`): the local owner's or the person's who started it. A person's Stop
// (`stoppedByPerson`) is one they can carry on from, so it leaves a resume handle (`./result-of.ts`).
//
// **Core closing is not a Stop** (`interrupt`, `./run-registry.ts` `close`): nobody asked the task to stop. It ends every
// wait as a Stop does, but cancels nothing: the closing service stops the attempt where it stands and keeps it
// (`../answer-first/attempt-in-flight/close.ts`), and the run waits for a person with its handle, as one Core was killed
// under does. Whichever comes first, a Stop or Core closing, is the one the run keeps.
//
// **The attempt it works on** (`attemptId`) is noted once that attempt's row is on the record, and written to its record
// at once, so a Core killed under it reads the run back as that attempt cut off, and its resume carries the same attempt
// on (`./run-store/restore.ts`, `./target-of.ts`).
//
// **A reader is told only what is on the record** (`keptEventsAfter`): an event reaches a program once the record that
// holds it is written (`recorded`, `./run-registry.ts`). So a Core killed under the run reads back every event any
// program was told, and numbers the ending it tells then after all of them: a program that followed the run hears
// how it ended, however far it had read. Before, an event was told as it was made and its record written after, saves
// combined, so a run read back after a kill could number its ending below what a program had read, and the program,
// which skips what it has read, never heard it.

import { fluxNodeAnswerFitsEvent, type FluxNodeCost, type FluxNodeOverrides, type FluxNodeEventAnswer, type FluxNodeOptions, type FluxNodeRunContext as FluxNodeRunRequestContext, type FluxNodeRunEvent, type FluxNodeRunResult, type FluxNodeRunSettings, type FluxNodeRunStateBody, type FluxNodeRunSummary } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmModelCaller } from "../../../../runtime/llm/index.ts";
import type { FluxNodeRunOwner } from "./callers/index.ts";
import type { FluxNodeServiceRefusal } from "./fluxnode-service.ts";
import { fluxNodeInputsWithheld, fluxNodeWithheldCarried, fluxNodeWithheldForProgram } from "./secrets/index.ts";

/** An event as a run tells it, before Core numbers and stamps it. */
export type FluxNodeRunEventBody = FluxNodeRunEvent extends infer Event ? Event extends FluxNodeRunEvent ? Omit<Event, "runId" | "seq" | "at"> : never : never;

/** What a run runs: the FluxNode at its spec, its Flow, and this run's inputs and settings. */
export type FluxNodeRunTarget = {
  name: string;
  specHash: string;
  projectId: string;
  flowId: string;
  flowPath: string;
};

/** What a resume continues with: everything of the request but how it was started. */
export type FluxNodeRunCarried = {
  inputs: JsonObject;
  options?: FluxNodeOptions | undefined;
  /** The request's own overrides; never given to a child run, and a resume keeps the first run's. */
  overrides?: FluxNodeOverrides | undefined;
  correlationId?: string | undefined;
  /** The execution its lasting acts belong to (`./act-scope/`): set as the run is launched, and a resume keeps the first run's. Never told. */
  actScope?: string | undefined;
  /** The attempt's task identity, preserved for a continuation even if pin state changes. Never told. */
  taskKey?: string | undefined;
  /** Admitted named target versions, never input values. A running pipeline keeps these versions if registration changes. */
  targets?: Record<string, string> | undefined;
  /** Where and for whom the run happens (t1114 I-1 `context`): a resume keeps the first run's. Never told. */
  context?: FluxNodeRunRequestContext | undefined;
};

type Wait = { event: FluxNodeRunEvent; settle: (answer: FluxNodeEventAnswer | undefined) => void; answeredBy: ((byPerson: boolean) => void) | undefined; answered: boolean };

/**
 * What a run is made with beside its target and request: whose it is; when it started where that is already known (a run
 * read back); the names of its inputs that its registration declares, kept by name in its record; and, for a run read
 * back, whether its record withheld any of its inputs, which its resume must then give again.
 */
export type FluxNodeRunMade = { owner?: FluxNodeRunOwner | undefined; startedAt?: number | undefined; inputNames?: readonly string[] | undefined; inputsWithheld?: boolean | undefined };

export class FluxNodeRun {
  readonly startedAt: number;
  readonly owner: FluxNodeRunOwner;
  /** The record this run was read back from withheld some of its inputs, so its resume must give them again (`./target-of.ts`). */
  readonly inputsWithheld: boolean;
  private readonly inputNames: readonly string[];
  private told: FluxNodeRunEvent[] = [];
  /** How many of its events the written record holds (header). */
  private onRecord = 0;
  private readonly listeners = new Set<() => void>();
  private readonly readers = new Set<() => void>();
  private readonly waits = new Map<string, Wait>();
  private readonly onStop: (() => void)[] = [];
  private stopped: { reason?: string | undefined; byPerson: boolean; byClose?: true | undefined } | undefined;
  private ended: FluxNodeRunResult | undefined;
  private spent: FluxNodeCost = { calls: 0, tokens: 0, usd: 0 };
  private eventIds = 0;
  /** The budget the run was given, once known, for its `cost` event. */
  budgetUsd: number | undefined;
  /** The digest of the run's resolved overrides, once known and only when it had any, for its result. */
  overridesDigest: string | undefined;
  /** The run's resolved settings with provenance, once known, kept on its record and result. */
  settings: FluxNodeRunSettings | undefined;
  /** The runtime sessions its attempt ran under, newest last: where a person's take over is held (`./run-control/`). */
  readonly sessionRunIds: string[] = [];
  /**
   * The run id of the attempt segment this run ran, once its attempt answered (`./run-fluxnode.ts`): a carried-on attempt's
   * record names only its latest, so its evidence finds the earlier segments here (`./evidence/flow-runs.ts`). Kept in its record; never told.
   */
  segmentRunId: string | undefined;
  /** The attempt this run carries on, by its id, where it resumes one (`./carry-on/`): found again by it, however the run ends. */
  carriesAttemptId: string | undefined;
  /** The attempt this run works on, once that attempt's row is on the record (header). Kept in its record; never told. */
  private workedAttemptId: string | undefined;
  /** Whose key pays for this run's model calls, when it is not the service's own caller: the person who started or resumed it. Never stored. */
  payer: AutomationStudioLlmModelCaller | undefined;

  /** `secrets`: the values of the run's secret inputs, withheld from every event and the result. */
  constructor(readonly runId: string, readonly target: FluxNodeRunTarget, readonly carried: FluxNodeRunCarried, readonly eventsPath: string, private readonly now: () => number, private secrets: readonly string[] = [], made: FluxNodeRunMade = {}) {
    this.startedAt = made.startedAt ?? now();
    this.owner = made.owner ?? { principal: "owner" };
    this.inputsWithheld = made.inputsWithheld === true;
    this.inputNames = made.inputNames ?? [];
  }

  /** More secret values to withhold from every event told and the result from now on: a pipeline's mapped calls bring theirs as they are made. */
  withhold(more: readonly string[]): void {
    const fresh = more.filter((text) => text !== "" && !this.secrets.includes(text));
    if (fresh.length) this.secrets = [...this.secrets, ...fresh];
  }

  /**
   * What the run carries as its stored record keeps it (`./run-store/`): every secret value withheld, and whether an
   * input was, now or in the record it was itself read back from.
   */
  carriedForRecord(): { carried: FluxNodeRunCarried; withheld: boolean } {
    const carried = fluxNodeWithheldCarried(structuredClone(this.carried), this.secrets, this.inputNames);
    return { carried, withheld: this.inputsWithheld || (this.secrets.some((text) => text !== "") && fluxNodeInputsWithheld(carried.inputs).length > 0) };
  }

  /** `value` as the program may read it: every secret input's value withheld, as in every event and the result. */
  withheld<T>(value: T): T {
    return fluxNodeWithheldForProgram(value, this.secrets);
  }

  get result(): FluxNodeRunResult | undefined {
    return this.ended;
  }

  get stopRequested(): boolean {
    return this.stopped !== undefined;
  }

  get stopReason(): string | undefined {
    return this.stopped?.reason;
  }

  /** The Stop came from the person whose run it is, so the run can be carried on from where it stopped. */
  get stoppedByPerson(): boolean {
    return this.stopped?.byPerson === true;
  }

  /** Core closed under the run before anything else stopped it (header): it waits to be carried on. */
  get interruptedByClose(): boolean {
    return this.stopped?.byClose === true;
  }

  /** The attempt this run works on, once its row is on the record; else the one it carries on (header). */
  get attemptId(): string | undefined {
    return this.workedAttemptId ?? this.carriesAttemptId;
  }

  /** Notes the attempt whose row is now on the record, and wakes every reader, so the run store writes it at once (header). */
  attemptKept(attemptId: string): void {
    if (this.ended || this.workedAttemptId !== undefined) return;
    this.workedAttemptId = attemptId;
    for (const listener of [...this.listeners]) listener();
  }

  /** Tells an event: numbered, stamped and kept, and every reader woken. Nothing after `ended`. */
  tell(body: FluxNodeRunEventBody): FluxNodeRunEvent | undefined {
    if (this.ended) return undefined;
    const event = fluxNodeWithheldForProgram({ ...body, runId: this.runId, seq: this.told.length + 1, at: this.now() } as FluxNodeRunEvent, this.secrets);
    this.told.push(event);
    for (const listener of [...this.listeners]) listener();
    return event;
  }

  /** A fresh id for an event that waits for an answer. */
  nextEventId(): string {
    this.eventIds += 1;
    return `${this.runId}.e${this.eventIds}`;
  }

  /**
   * Tells an event that waits, and waits for its answer: until `until` (epoch ms) when given, and
   * never past the run's Stop or end. No answer by then is `undefined`. `answeredBy` is told, as it is
   * answered, whether a person answered or a program did.
   */
  async waitFor(body: Extract<FluxNodeRunEventBody, { eventId: string }>, until?: number, answeredBy?: (byPerson: boolean) => void): Promise<FluxNodeEventAnswer | undefined> {
    if (this.stopped || this.ended) return undefined;
    const event = this.tell(body);
    if (!event) return undefined;
    return await new Promise<FluxNodeEventAnswer | undefined>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (answer: FluxNodeEventAnswer | undefined): void => {
        if (timer !== undefined) clearTimeout(timer);
        this.waits.delete(body.eventId);
        resolve(answer);
      };
      this.waits.set(body.eventId, { event, settle, answeredBy, answered: false });
      if (until !== undefined) timer = setTimeout(() => settle(undefined), Math.max(0, until - this.now()));
    });
  }

  /** The answer to a waiting event, the program's or (`byPerson`) a person's own, or why it is refused. */
  answer(answer: FluxNodeEventAnswer, byPerson = false): FluxNodeServiceRefusal | undefined {
    if (this.ended) return { code: "run_ended", message: "This run has ended, so nothing in it waits for an answer." };
    const wait = this.waits.get(answer.eventId);
    if (!wait) {
      const told = this.told.find((event) => "eventId" in event && event.eventId === answer.eventId);
      return told ? { code: "event_already_answered", message: "That event was already answered, or stopped waiting." } : { code: "unknown_event", message: "This run has no event with that id." };
    }
    if (!fluxNodeAnswerFitsEvent(wait.event, answer)) return { code: "answer_mismatch", message: `That event waits for a ${answerKindOf(wait.event)}.` };
    wait.answered = true;
    wait.answeredBy?.(byPerson);
    wait.settle(answer);
    return undefined;
  }

  /** The Stop: recorded once, every wait settled, and whoever stops the attempt told. `byPerson` when the person whose run it is pressed it. */
  stop(reason?: string, byPerson = false): void {
    if (this.stopped || this.ended) return;
    this.stopped = { reason, byPerson };
    for (const wait of [...this.waits.values()]) wait.settle(undefined);
    for (const stopIt of this.onStop.splice(0)) stopIt();
  }

  /** Core closing under the run (header): every wait ended, as a Stop ends them, and nothing cancelled. A Stop already asked for stays. */
  interrupt(reason: string): void {
    if (this.stopped || this.ended) return;
    this.stopped = { reason, byPerson: false, byClose: true };
    for (const wait of [...this.waits.values()]) wait.settle(undefined);
    for (const stopIt of this.onStop.splice(0)) stopIt();
  }

  /** Runs `stopIt` on the Stop, at once if it already came. */
  whenStopped(stopIt: () => void): void {
    if (this.stopped) stopIt();
    else this.onStop.push(stopIt);
  }

  /** The run's ending: its cost, then `ended`, the last event, and every wait settled. */
  end(given: FluxNodeRunResult): void {
    if (this.ended) return;
    const result = fluxNodeWithheldForProgram(given, this.secrets);
    this.spent = result.cost;
    for (const wait of [...this.waits.values()]) wait.settle(undefined);
    this.tell({ type: "cost", cost: result.cost, budgetUsd: this.budgetUsd ?? 0 });
    this.tell({ type: "ended", result });
    this.ended = result;
    this.onStop.splice(0);
    // Woken once more now that it has ended, so a reader of its state (the run store) sees the result.
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * Puts back what a stored run had told and how it ended (`./run-store/`): no reader is woken and nothing is told
   * again. A run that never ended (Core stopped under it) is ended by its reader afterwards, with `end`.
   */
  restore(told: readonly FluxNodeRunEvent[], result: FluxNodeRunResult | undefined, budgetUsd: number | undefined, settings?: FluxNodeRunSettings | undefined): void {
    this.told = told.map((event) => structuredClone(event));
    // Read back from its record, so on it.
    this.onRecord = this.told.length;
    this.budgetUsd = budgetUsd;
    this.settings = settings === undefined ? undefined : structuredClone(settings);
    if (result) {
      this.ended = structuredClone(result);
      this.spent = { ...result.cost };
    }
  }

  eventsAfter(seq: number): FluxNodeRunEvent[] {
    return this.told.slice(Math.max(0, seq));
  }

  /** The events after `seq` that the written record holds: what a reader is told (header). */
  keptEventsAfter(seq: number): FluxNodeRunEvent[] {
    return this.told.slice(Math.max(0, seq), this.onRecord);
  }

  /** The record holding its first `count` events is written (`./run-registry.ts`): every reader is woken once more are kept. */
  recorded(count: number): void {
    const kept = Math.min(count, this.told.length);
    if (kept <= this.onRecord) return;
    this.onRecord = kept;
    for (const reader of [...this.readers]) reader();
  }

  /** Called each time more of its events are on the record; the answer removes it. */
  listenKept(reader: () => void): () => void {
    this.readers.add(reader);
    return () => this.readers.delete(reader);
  }

  /** Called on every new event, and once more when it ends; the answer removes it. */
  listen(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  state(): FluxNodeRunStateBody {
    const waiting = [...this.waits.keys()];
    return {
      runId: this.runId, name: this.target.name, specHash: this.target.specHash, state: this.ended?.status ?? "running", startedAt: this.startedAt,
      eventsPath: this.eventsPath, cost: { ...this.spent },
      // The ids are the oldest 64 that wait; `waitingCount` says how many wait in all, so a run with more is told as such.
      ...(waiting.length ? { waitingEventIds: waiting.slice(0, 64), waitingCount: waiting.length } : {}),
      ...(this.carried.correlationId === undefined ? {} : { correlationId: this.carried.correlationId }),
      ...(this.ended ? { result: this.ended } : {})
    };
  }

  summary(): FluxNodeRunSummary {
    return {
      runId: this.runId, name: this.target.name, specHash: this.target.specHash, state: this.ended?.status ?? "running", startedAt: this.startedAt,
      ...(this.ended ? { endedAt: this.ended.timings.endedAt, path: this.ended.path } : {}), cost: { ...this.spent },
      ...(this.carried.correlationId === undefined ? {} : { correlationId: this.carried.correlationId })
    };
  }
}

function answerKindOf(event: FluxNodeRunEvent): string {
  if (event.type === "person_needed") return "person_answer";
  if (event.type === "check_needed") return "check_answer";
  return "transform_answer";
}
