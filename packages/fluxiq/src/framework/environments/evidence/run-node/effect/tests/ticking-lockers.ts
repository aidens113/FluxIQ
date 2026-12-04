// The parcel lockers with a vote control whose count anyone's vote raises, a clock,
// and a control that something ticks inside.

import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityRecord, environmentViewNodes } from "../../../../../../runtime/environment-nodes/index.ts";
import { lockerNode, lockers, lockerScreen } from "../../tests/parcel-lockers.ts";
import { EnvironmentSelfChanges, type EnvironmentMadeAct } from "../index.ts";

/** A new screen each time: the votes, the seconds left, what is inside Queue, and what else it changes. */
export function tickingScreen(over: { votes?: number; seconds?: number; inside?: number; chosen?: boolean; held?: number; screen?: string; settled?: boolean } = {}): EnvironmentView {
  const { votes = 12, seconds = 60, inside = 4, settled = true, ...rest } = over;
  const screen = lockerScreen({
    ...rest,
    extra: [
      lockerNode("r-vote", { kind: "button", label: `Vote (${votes})`, slot: "vote", path: "screen/vote" }, ["press"]),
      lockerNode("r-queue", { kind: "button", label: "Queue", slot: "queue", path: "screen/queue" }, ["press"], { children: [lockerNode("r-queue-count", { kind: "badge", label: `${inside} ahead`, path: "screen/queue/count" })] }),
      lockerNode("r-clock", { kind: "note", label: `Closes in ${seconds}`, path: "screen/clock" })
    ]
  });
  return { ...screen, settled };
}

/** A screen of one control and a clock, and nothing else. */
export function bareScreen(seconds: number): EnvironmentView {
  return { settled: true, nodes: [lockerNode("r-start", { kind: "button", label: "More time", slot: "start", path: "bare/start" }, ["press"]), lockerNode("r-clock", { kind: "note", label: `Closes in ${seconds}`, path: "bare/clock" })] };
}

export function tickingLockers() {
  const made = lockers();
  const { store, rules } = made.context;
  const sessionId = made.client.sessions()[0]!.sessionId;
  const changes = EnvironmentSelfChanges.of(store, rules);
  return {
    ...made, store, rules, sessionId, changes,
    /** Sends the screens with nobody acting. */
    idle: (...views: readonly EnvironmentView[]) => {
      for (const view of views) made.client.sendView(view);
    },
    /** An act on the nodes with these refs, made on the newest screen, which the client answers with `after`. */
    act: (refs: readonly string[], after?: EnvironmentView, over: Partial<EnvironmentMadeAct> = {}): EnvironmentMadeAct => {
      const before = store.latest(sessionId)!;
      const node = (ref: string): EnvironmentNode => environmentViewNodes(before).find((each) => each.ref === ref)!;
      const targets = Object.fromEntries(refs.map((ref, at) => [`target${at}`, environmentNodeIdentityRecord(rules, node(ref)).attributes]));
      const ended = changes.acting(sessionId);
      if (after !== undefined) store.accept(sessionId, after);
      ended(store.latest(sessionId));
      return { sessionId, before, targets, lasting: false, ...over };
    }
  };
}
