import type { AutomationStudioRecordJsonWalkOptions } from "@fluxiq/contracts/records";

/**
 * How every presented value is encoded: canonical key order, own data
 * descriptors of frozen containers only, and strings or keys in pieces of at
 * most 4096 input units so no huge leaf is ever encoded whole. The piece size
 * is traversal granularity, never a limit on what is shown in total.
 */
export const MODEL_PRESENTATION_CANONICAL: Readonly<AutomationStudioRecordJsonWalkOptions> = Object.freeze({ canonical: true, read: "frozen-own-data", leafUnits: 4096 });
