import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY } from "../../../../../engine/automation/index.ts";
import type { EnvironmentViewStore } from "../../../views/index.ts";
import { environmentRetryWait } from "../retries/index.ts";

/**
 * One more look, with no command to look: the session's newest view once
 * `enough` holds of a settled one, waiting on what the client reports and no
 * longer than Core's retry policy waits between attempts.
 */
export async function environmentNextView(store: EnvironmentViewStore, sessionId: string, enough: (view: EnvironmentView) => boolean, signal?: AbortSignal): Promise<EnvironmentView | undefined> {
  const standing = (): boolean => {
    const view = store.latest(sessionId);
    return view?.settled === true && enough(view);
  };
  await environmentRetryWait(store, standing, Math.max(...AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY.backoffMs), signal);
  return store.latest(sessionId);
}
