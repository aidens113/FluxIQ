import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentClientPort } from "../client/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { EnvironmentViewStore } from "../views/index.ts";

/**
 * The view store of one offline engine run: the environment's own store over the engine's gateway,
 * which keeps every view the recording feeds it as the live store keeps a client's, and which takes
 * a ready session that has fed none yet to be in `start`, the view the recording began in
 * (`./start-view.ts`). A view the recording feeds before the first act wins over it.
 */
export class EnvironmentSeededViewStore extends EnvironmentViewStore {
  constructor(environment: Environment, names: EnvironmentNames, private readonly sessionsOf: EnvironmentClientPort, private readonly start: () => EnvironmentView | undefined) {
    super(environment, names, sessionsOf);
  }

  override sessions(): string[] {
    const start = this.start();
    if (start !== undefined) {
      for (const session of this.sessionsOf.sessions()) {
        if (session.status === "ready" && this.latest(session.sessionId) === undefined) this.accept(session.sessionId, start);
      }
    }
    return super.sessions();
  }
}
