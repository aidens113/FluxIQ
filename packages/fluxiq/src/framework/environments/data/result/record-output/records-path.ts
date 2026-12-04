/**
 * Where a dispatched read's answer holds the rows its record output saves. Core's
 * capture narrows the list here to the saved columns; the whole rows, with the
 * nodes a repeat acts on, stay beside it under `data`.
 */
export const ENVIRONMENT_RECORDS_PATH = "records";
