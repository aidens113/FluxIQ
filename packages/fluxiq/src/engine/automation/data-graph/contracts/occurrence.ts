import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/records";

/** Host-issued actual read identity/order, never model receipts or a selected preview. */
export type ResultDataGraphReadOccurrence = { occurrenceId: string; read: object; schema?: AutomationStudioRecordSchema };
