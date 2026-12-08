/** A usage event id was reused for a different event; the first one stands, and a correction is a new adjustment event. */
export class CommerceUsageConflictError extends Error {
  constructor(readonly eventId: string) {
    super("Commerce usage conflict: event-reused");
    this.name = "CommerceUsageConflictError";
  }
}
