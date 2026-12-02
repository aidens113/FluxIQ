// The model's stated reason for a call, said only as far as what happened
// bears it out (t378).
//
// The observer said a decision's reason the moment `decide` returned, as the
// heading of the call it made. A call sent again unchanged made that a claim
// the chat then contradicted: Lane C (`run-mv0fuotv-805294d7`, steps
// 0037-0042) showed "Resubmitting the corrected Flow: the repeat now sits on
// the read step ..." three times over a script that had not changed by a
// byte, each refused as a repeat before it ran.
//
// So the reason of a call identical to one decided before is held until Core
// has answered the call. A call that runs (an identical one may, once the page
// has changed) is said as the model said it; one never run is said in Core's
// words of what happened instead. Every other reason is said at once, as
// before.

import type { ClientGatewayActivityPhase } from "@fluxiq/contracts/client-gateway";
import { emitAutomationStudioActivityThought } from "../thought.ts";

type Call = { callId: string; toolId: string; value?: unknown };
type Thought = { phase: ClientGatewayActivityPhase; title: string; text: unknown };
type Held = { thought: Thought; call: Call; repeat: boolean };

/** Said of a call sent again unchanged, which Core did not run. */
const AGAIN_STEP = "This is exactly the step it had already tried, so it was not done again.";
/** Said of a call Core did not run for another reason. */
const NOT_RUN = "This was not done.";

/**
 * A call's identity for "sent again unchanged": its tool and its input as
 * written. A decision's input is parsed JSON (`../../llm/evidence-loop-decision.ts`),
 * so it always writes back down.
 */
function keyOf(call: Call): string {
  return `${call.toolId} ${JSON.stringify(call.value) ?? ""}`;
}

/**
 * One loop's narration: `decided` as `decide` returns (says the reason now, or
 * holds it); `ran` as the held call starts; `ended` as a held call ends --
 * `declined` when it threw; `unrun` when the loop moved on, or stalled,
 * without running it.
 */
export function automationStudioActivityNarration(): {
  decided(thought: Thought, call: Call | undefined): void;
  ran(call: Call): void;
  ended(call: Call, failed: "declined" | undefined): void;
  unrun(): void;
} {
  const decided = new Set<string>();
  let held: Held | undefined;
  // A decision that gave no reason has nothing to bear out or correct: its call's own card says it.
  const say = (thought: Thought, text?: string): void => {
    if (typeof thought.text !== "string" || !thought.text.trim()) return;
    emitAutomationStudioActivityThought({ phase: thought.phase, title: thought.title, text: text ?? thought.text });
  };
  const same = (call: Call): boolean => held !== undefined && held.call.callId === call.callId && held.call.toolId === call.toolId;
  return {
    decided: (thought, call) => {
      if (!call) return say(thought);
      const key = keyOf(call);
      const repeat = decided.has(key);
      decided.add(key);
      if (repeat) held = { thought, call, repeat };
      else say(thought);
    },
    ran: (call) => {
      if (!held || !same(call)) return;
      say(held.thought);
      held = undefined;
    },
    ended: (call, failed) => {
      if (!held || !same(call)) return;
      const { thought } = held;
      held = undefined;
      say(thought, failed === undefined ? undefined : NOT_RUN);
    },
    unrun: () => {
      if (!held) return;
      const { thought, repeat } = held;
      held = undefined;
      say(thought, repeat ? AGAIN_STEP : NOT_RUN);
    }
  };
}
