// A look Core takes itself whose answer the model is shown, said in the frame of
// the call that takes it (t1147).
//
// **Why.** A forward run of the draft (`core.run_flow` running on from a step)
// ends by looking at where it left the client, with the loop's opening tool and
// that tool's own opening input (`../node-tools/run/flow-part.ts`), and the answer
// becomes the view the model holds (t869), so what it shows may be named. The
// opening input is Core's alone: a domain answers it with the view only to Core,
// and refuses it from the model, which has no tool to look. A domain told Core's
// opening apart by the opening call id, which the forward run's look does not
// carry, so the look was refused (`core.show_more.invalid`, found live by t1145)
// and the model was told nothing of where the run had left it.
//
// **How it is said.** The look runs inside `runAsAutomationStudioShownCoreLook`;
// the registry binding reads the marker as it frames the call and writes
// `look: "shown"` into the frame a domain reads (`./evidence-build-scope.ts`).
// Never derived from a call id's shape, so nothing a model writes can set it. It
// differs from a move Core makes itself (`./core-move.ts`), whose look the model
// is not shown and which a domain therefore answers without presenting it.
//
// **One marker per process, however many copies of Core it loads**, as for the
// core move: kept under a registered symbol every copy of this module finds.

import { AsyncLocalStorage } from "node:async_hooks";

/** The registered key every copy of this module keeps the one marker under (header). */
const STORE = Symbol.for("fluxiq.automation-studio.shown-core-look");

type Store = AsyncLocalStorage<true>;

const holder = globalThis as typeof globalThis & { [STORE]?: Store };
const looks: Store = holder[STORE] ??= new AsyncLocalStorage<true>();

/** Runs `fn` as a look Core takes itself and shows the model (header): every registry call it makes is framed `look: "shown"`. */
export function runAsAutomationStudioShownCoreLook<T>(fn: () => T): T {
  return looks.run(true, fn);
}

/** Whether the current call is part of a look Core takes itself and shows the model (header). */
export function automationStudioShownCoreLookRunning(): boolean {
  return looks.getStore() === true;
}
