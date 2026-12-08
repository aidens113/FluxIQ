import type { EnvironmentEnrolmentTickets } from "../../environments/index.ts";
import { ComputeRefusal } from "../model/index.ts";

/**
 * The runner enrolment tickets of starts in flight. A host asks for its runner's ticket during
 * `environment.start` (the `enrolment.ticket` call); the ticket comes from the controller's enrolment
 * session of exactly that start, keyed by environment and epoch, and only while the start runs.
 */
export class ComputeStartTickets {
  private readonly open = new Map<string, EnvironmentEnrolmentTickets>();

  /** Opens the start's ticket source; `close` ends it. */
  begin(environmentId: string, epoch: number, source: EnvironmentEnrolmentTickets): () => void {
    const id = `${environmentId}#${epoch}`;
    this.open.set(id, source);
    return () => {
      if (this.open.get(id) === source) this.open.delete(id);
    };
  }

  /** One ticket for the start in flight at this epoch; refused when none is. */
  take(environmentId: string, epoch: number): string {
    const source = this.open.get(`${environmentId}#${epoch}`);
    if (source === undefined) throw new ComputeRefusal("not-allowed", "No start of that environment is in flight.");
    return source.takeEnrolmentTicket();
  }
}
