/**
 * The bytes one attempt keeps of what its dispatches reported about layers (`./limit.ts`): of the layers they closed,
 * which add up, and of the obstruction it holds, which is the latest one that read and stands in place of the one before.
 */
export type AutomationStudioLayersReportKept = { clearedLayers: number; obstruction: number };
