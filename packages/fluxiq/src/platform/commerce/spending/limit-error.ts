/** A limit change that cannot be made: `not-found` (no such limit in this workspace) or `duplicate` (that key and scope already has one). */
export class SpendingLimitError extends Error {
  constructor(readonly code: "not-found" | "duplicate") {
    super(`Spending limit: ${code}`);
    this.name = "SpendingLimitError";
  }
}
