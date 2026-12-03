import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { automationStudioRunOverrides } from "../../../runtime/run-overrides/index.ts";
import type { EnvironmentViewStore } from "./view-store.ts";

/** The one client an action goes to and its newest view, or why there is none to choose. */
export type EnvironmentClientSession = { ok: true; sessionId: string; view: EnvironmentView } | { ok: false; code: "environment.no_client" | "environment.client_ambiguous"; message: string };

/** The session each run acts in, by store and by the run's own frame, so it goes with the run and one run never reads another's. */
const heldByRun = new WeakMap<EnvironmentViewStore, WeakMap<object, string>>();

/**
 * The session an action goes to, of the ready ones the run may act in (the
 * store's own, `../host-runtime/run-sessions/`): the one the run already acts
 * in while it is among them, so a client that connects during a run neither
 * takes the run over nor stops it; otherwise the only one. With none, or more
 * than one and nothing to choose by, it is refused with what there is, never
 * guessed. A run is told by its own overrides frame; work outside every run
 * holds nothing.
 */
export function environmentClientSession(environment: Environment, store: EnvironmentViewStore): EnvironmentClientSession {
  const sessions = store.sessions();
  const run = automationStudioRunOverrides();
  const held = run === undefined ? undefined : heldByRun.get(store)?.get(run);
  const sessionId = held !== undefined && sessions.includes(held) ? held : sessions[0];
  if (sessionId === undefined) return { ok: false, code: "environment.no_client", message: `No ${environment.title} client has sent a ${environment.words.view}.` };
  if (sessionId !== held && sessions.length > 1) return { ok: false, code: "environment.client_ambiguous", message: `${sessions.length} ${environment.title} clients are connected (${sessions.join(", ")}); one must be chosen.` };
  if (run !== undefined) {
    const runs = heldByRun.get(store) ?? new WeakMap<object, string>();
    heldByRun.set(store, runs.set(run, sessionId));
  }
  return { ok: true, sessionId, view: store.latest(sessionId)! };
}
