// The run each evidence loop belongs to, as an async-context frame
// (`./within-run.ts` opens one, `./at-run-end.ts` registers in it).
//
// A run is the outermost evidence loop in an async chain: a build, a repair or
// an attempt's round. A loop started inside another (a trial inside a build)
// joins the run it is in. What a domain keeps for a run, it can register to
// release when that run ends, from any call the run makes into it, without Core
// knowing what it keeps.
//
// One store per process, however many copies of Core it loads, under a
// registered symbol (the pattern of `../role-routing/ladder/frame.ts`): a frame
// one copy opens is the one every copy reads.

import { AsyncLocalStorage } from "node:async_hooks";

/** One open run: whether it has ended, and what to call when it does, by owner and key. */
type Frame = { ended: boolean; readonly ends: Map<object, Map<string, () => void>> };

const STORE = Symbol.for("fluxiq.automation-studio.llm-run-end");

const holder = globalThis as typeof globalThis & { [STORE]?: AsyncLocalStorage<Frame> };

/** The frames of open runs (header). */
export const automationStudioLlmRunFrames: AsyncLocalStorage<Frame> = holder[STORE] ??= new AsyncLocalStorage<Frame>();
