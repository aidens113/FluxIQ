import { automationStudioRunSecrets } from "../../../run-secrets/index.ts";
import type { AutomationStudioGatewayTraceSecretInput } from "../types.ts";

/**
 * The secret inputs one trace withholds: those of the run it was opened in, and of every run that has recorded into
 * it since, each read from the async context the event was recorded in (`automationStudioRunSecrets`).
 *
 * A trace is opened in its run's context, but what it records does not always arrive there: a client's answer and a
 * command sent once its client came back are recorded where the socket hands them over, which knows no run. So the
 * trace keeps, in memory and only while it is open, what it was told in its run's context, and withholds that from
 * every event, wherever the event was recorded. Nothing here is ever written: the values live as long as the trace's
 * screen does.
 */
export class AutomationStudioGatewayTraceSecretInputs {
  private readonly known = new Map<string, AutomationStudioGatewayTraceSecretInput>();
  private listed: readonly AutomationStudioGatewayTraceSecretInput[] = [];

  /** Starts with the secret inputs of the calling context's run, if any. */
  constructor() {
    this.noteCurrent();
  }

  /** Adds the secret inputs of the calling context's run, if any. */
  noteCurrent(): void {
    const secrets = automationStudioRunSecrets();
    if (secrets === undefined) return;
    let added = false;
    for (const [name, text] of Object.entries(secrets)) {
      if (typeof text !== "string" || text === "") continue;
      const key = `${name}\n${text}`;
      if (this.known.has(key)) continue;
      this.known.set(key, Object.freeze({ name, text }));
      added = true;
    }
    if (added) this.listed = Object.freeze([...this.known.values()]);
  }

  /** Every secret input known so far. */
  list(): readonly AutomationStudioGatewayTraceSecretInput[] {
    return this.listed;
  }
}
