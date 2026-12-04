// Follows FluxNode runs for the chat: each run's events, read from the port as they come,
// become the activity rows the chat draws, a question waiting on the person, and, when the
// run ends, its outcome. Everything a press does for a run (Stop, Take over, Hand back, the
// person's answer) goes through the port from here. No DOM.
//
// A run's events end with `ended`. A stream that closes without it is read once for the run's
// state, and a run still running is followed again from the last event, until it ends or the
// follower is disposed: a dropped connection never ends a run.

import type { ClientGatewayActivity } from "fluxiq/ui";
import type { ChatResult, ChatTaskOutcome, FluxNodeRunEventView, FluxNodeRunPort, FluxNodeRunResultView } from "../ports/index.ts";
import { fluxNodeActivities } from "./activities.ts";
import { fluxNodeAskResolved } from "./ask-resolved.ts";
import { fluxNodeHeld } from "./held.ts";
import { fluxNodeMode } from "./mode.ts";
import { fluxNodeOutcome } from "./outcome.ts";

/** A question the run waits on the person for. */
export type FluxNodeQuestion = { runId: string; eventId: string; need: "sign_in" | "human_check" | "confirm" | "other"; reason: string };

/** What a change was: the rows (draw again) or an outcome (read the thread's outcomes again too). */
export type FluxNodeChange = "events" | "outcome";

/** What the follower needs of the chat. */
export type FluxNodeFollowerDeps = {
  port: FluxNodeRunPort;
  /** The project and thread a run is shown in, read when it is followed. */
  where: () => { projectId?: string; conversationId?: string };
  onChange: (change: FluxNodeChange) => void;
  /** How long to wait before following a dropped stream again, in ms. */
  retryMs?: number;
};

/** The follower. */
export type FluxNodeFollower = {
  /** `continues`: the run this one carries on, whose own ending then offers nothing more to press. */
  follow(run: { runId: string; name?: string; continues?: string }): void;
  owns(runId: string): boolean;
  /** Every followed run's rows, oldest run first. */
  activities(): ClientGatewayActivity[];
  /** `offline` while any followed run is in an offline pass, else `live`. */
  mode(): "live" | "offline";
  /** The question waiting on the person, if any. */
  question(): FluxNodeQuestion | null;
  /** Reads an ended run again, as Core now has it: one read before Core restarted may ask for its secret inputs since. */
  refresh(runId: string): Promise<void>;
  /** Each ended run's outcome, oldest first; of an attempt carried on, the newest run's. */
  outcomes(): ChatTaskOutcome[];
  answer(question: FluxNodeQuestion, answer: "done" | "declined"): Promise<ChatResult<void>>;
  stop(runId: string): Promise<ChatResult<void>>;
  control(runId: string, action: "take_over" | "hand_back"): Promise<ChatResult<void>>;
  dispose(): void;
};

type Run = {
  runId: string;
  name?: string;
  where: { projectId?: string; conversationId?: string };
  events: FluxNodeRunEventView[];
  extra: ClientGatewayActivity[];
  budgetUsd?: number;
  steps: number;
  question: FluxNodeQuestion | null;
  outcome?: ChatTaskOutcome;
  /** Another followed run carries this one on. */
  carriedOn?: true;
};

/** What a run that is being carried on still shows: what it found and why it waited, with nothing left to press. */
function withoutCarryOn({ resumeHandle: _handle, secretInputsNeeded: _needed, ...outcome }: ChatTaskOutcome): ChatTaskOutcome {
  return outcome;
}

const newest = (run: Run): { seq: number; at: number } => {
  const last = run.events[run.events.length - 1];
  return last === undefined ? { seq: 0, at: Date.now() } : { seq: last.seq, at: Math.max(last.at, Date.now()) };
};

/** Creates the follower over `deps.port`. */
export function createFluxNodeFollower(deps: FluxNodeFollowerDeps): FluxNodeFollower {
  const runs = new Map<string, Run>();
  let disposed = false;

  function take(run: Run, event: FluxNodeRunEventView): void {
    if (run.events.some((held) => held.seq === event.seq && held.type === event.type)) return;
    run.events.push(event);
    if (event.type === "step" && event.state === "started") run.steps += 1;
    if (event.type === "cost") run.budgetUsd = event.budgetUsd;
    if (event.type === "person_needed") run.question = { runId: run.runId, eventId: event.eventId, need: event.need, reason: event.reason };
    if (event.type === "ended") {
      run.question = event.result.status === "waiting_for_person" ? run.question : null;
      run.outcome = outcomeOf(run, event.result);
    }
  }

  function outcomeOf(run: Run, result: FluxNodeRunResultView): ChatTaskOutcome {
    return fluxNodeOutcome(result, { ...(run.where.projectId === undefined ? {} : { projectId: run.where.projectId }), ...(run.budgetUsd === undefined ? {} : { budgetUsd: run.budgetUsd }), liveSteps: run.steps });
  }

  async function watch(run: Run): Promise<void> {
    while (!disposed && run.outcome === undefined) {
      try {
        const after = run.events.length === 0 ? undefined : run.events[run.events.length - 1]!.seq;
        for await (const event of deps.port.events(run.runId, after)) {
          if (disposed) return;
          take(run, event);
          deps.onChange(event.type === "ended" ? "outcome" : "events");
        }
      } catch { /* best-effort: a dropped stream is read below, then followed again */ }
      if (disposed || run.outcome !== undefined) return;
      // A port never throws; a failed read is a result that says so, and the run is followed again.
      const state = await deps.port.read(run.runId);
      const result = state.ok ? state.value.result : undefined;
      if (result !== undefined && run.outcome === undefined) {
        take(run, { type: "ended", runId: run.runId, seq: (run.events[run.events.length - 1]?.seq ?? 0) + 1, at: result.timings.endedAt, result });
        deps.onChange("outcome");
        return;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, deps.retryMs ?? 1000));
    }
  }

  const ofQuestion = (question: FluxNodeQuestion): Run | undefined => runs.get(question.runId);

  return {
    follow(started) {
      if (disposed || runs.has(started.runId)) return;
      const before = started.continues === undefined ? undefined : runs.get(started.continues);
      if (before !== undefined) before.carriedOn = true;
      const run: Run = { runId: started.runId, ...(started.name === undefined ? {} : { name: started.name }), where: deps.where(), events: [], extra: [], steps: 0, question: null };
      runs.set(started.runId, run);
      deps.onChange("events");
      void watch(run);
    },
    owns: (runId) => runs.has(runId),
    activities() {
      return [...runs.values()].flatMap((run) => [...fluxNodeActivities(run.events, run.where), ...run.extra].sort((a, b) => a.sequence - b.sequence));
    },
    mode: () => ([...runs.values()].some((run) => run.outcome === undefined && fluxNodeMode(run.events) === "offline") ? "offline" : "live"),
    question() {
      for (const run of [...runs.values()].reverse()) if (run.question !== null && run.outcome === undefined) return run.question;
      return null;
    },
    async refresh(runId) {
      const run = runs.get(runId);
      if (run?.outcome === undefined) return;
      const state = await deps.port.read(runId);
      const result = state.ok ? state.value.result : undefined;
      if (disposed || result === undefined) return;
      run.outcome = outcomeOf(run, result);
      deps.onChange("outcome");
    },
    outcomes() {
      const newest = new Map<string, ChatTaskOutcome>();
      for (const run of runs.values()) {
        if (run.outcome === undefined) continue;
        const { attemptId } = run.outcome.attempt;
        // Put back at the end: the order is that of the runs that tell them.
        newest.delete(attemptId);
        newest.set(attemptId, run.carriedOn === true ? withoutCarryOn(run.outcome) : run.outcome);
      }
      return [...newest.values()];
    },
    async answer(question, answer) {
      const run = ofQuestion(question);
      const reply = await deps.port.answer(question.runId, question.eventId, answer);
      if (reply.ok && run !== undefined) {
        if (run.question?.eventId === question.eventId) run.question = null;
        run.extra.push(fluxNodeAskResolved(question, answer, newest(run), run.where));
        deps.onChange("events");
      }
      return reply;
    },
    stop: (runId) => deps.port.stop(runId),
    async control(runId, action) {
      const run = runs.get(runId);
      const reply = await deps.port.control(runId, action);
      if (reply.ok && run !== undefined) {
        run.extra.push(fluxNodeHeld(runId, action === "take_over" ? "paused" : "running", newest(run), run.where));
        deps.onChange("events");
      }
      return reply;
    },
    dispose() {
      disposed = true;
      runs.clear();
    }
  };
}
