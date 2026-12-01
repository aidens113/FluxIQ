import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewStore } from "./view-store.ts";

/** The one client an action goes to and its newest view, or why there is none to choose. */
export type EnvironmentClientSession = { ok: true; sessionId: string; view: EnvironmentView } | { ok: false; code: "environment.no_client" | "environment.client_ambiguous"; message: string };

/**
 * The session an action goes to: the one ready client that has sent this
 * environment a view. None, or more than one, is refused rather than guessed;
 * choosing among several hosts is phase 2's runtime routing.
 */
export function environmentClientSession(environment: Environment, store: EnvironmentViewStore): EnvironmentClientSession {
  const sessions = store.sessions();
  if (sessions.length === 0) return { ok: false, code: "environment.no_client", message: `No ${environment.title} client has sent a ${environment.words.view}.` };
  if (sessions.length > 1) return { ok: false, code: "environment.client_ambiguous", message: `${sessions.length} ${environment.title} clients are connected; one must be chosen.` };
  const sessionId = sessions[0]!;
  return { ok: true, sessionId, view: store.latest(sessionId)! };
}
