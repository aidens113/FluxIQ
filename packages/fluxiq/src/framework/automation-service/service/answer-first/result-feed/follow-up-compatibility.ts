// Whether an incoming draft read step (`add`) may follow or replace an existing result group without losing accumulated rows.
import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import type { AutomationStudioAnswerFirstResultStep } from "../result/index.ts";
import type { AutomationStudioAnswerFirstResultRead, AutomationStudioAnswerFirstResultWrites } from "../result/index.ts";
import { automationStudioResultHeldColumn } from "../../../../../runtime/result-verification/index.ts";

export function automationStudioAnswerFirstIsIncompatibleFollowUp(input: {
  intermediate: boolean;
  priorGroup: readonly AutomationStudioAnswerFirstResultStep[];
  incomingWrites: AutomationStudioAnswerFirstResultWrites | undefined;
  read: AutomationStudioAnswerFirstResultRead;
  schemas: ReadonlyMap<string, AutomationStudioRecordSchema>;
  sureContractColumns: readonly string[] | undefined;
  processingColumns: readonly string[] | undefined;
}): boolean {
  if (input.intermediate) return false;
  const priorOutput = input.priorGroup.at(-1);
  const priorCaptures = input.priorGroup.flatMap((step) => step.pages);
  if (!priorOutput || !priorCaptures.some((entry) => entry.kept.length > 0)) return false;

  const priorCols = new Set([
    ...input.priorGroup.flatMap((step) => Object.keys(step.reads.fields)),
    ...priorCaptures.flatMap((entry) => input.schemas.get(entry.source)?.fields.filter((f) => f.handling !== "exclude").map((f) => f.id) ?? []),
    ...priorCaptures.flatMap((entry) => entry.kept.flatMap((row) => Object.keys(row)))
  ]);
  const incomingCols = new Set([
    ...Object.keys(input.read.version.fields),
    ...(input.schemas.get(input.read.source)?.fields.filter((f) => f.handling !== "exclude").map((f) => f.id) ?? []),
    ...input.read.kept.flatMap((row) => Object.keys(row))
  ]);

  if (input.read.version.listKey === undefined) {
    if (input.incomingWrites !== undefined) return false;
    const priorRowsCount = priorCaptures.reduce((sum, entry) => sum + entry.kept.length, 0);
    const scalarIncoming = input.read.kept.length <= 1 && incomingCols.size <= 1;
    return (priorRowsCount > 1 || priorCols.size > 1) && scalarIncoming;
  }

  const sameOutput = (input.incomingWrites?.datasetId ?? undefined) === (priorOutput.writes?.datasetId ?? undefined);
  if (!(sameOutput || input.incomingWrites?.append === true)) return false;
  if (input.incomingWrites?.datasetId !== undefined && !input.incomingWrites.append) return false;
  if (!input.priorGroup.some((step) => step.reads.listKey !== undefined)) return false;
  if (input.priorGroup.some((step) => step.reads.listKey === input.read.version.listKey)) return false;
  if (input.read.kept.length === 0) return true;

  // A cross-page 1-row multi-column record read, or a follow-up covering strictly more asked/processing columns, replaces an earlier listing cleanly.
  if (input.read.version.listKey.startsWith("record:") && input.read.kept.length === 1 && incomingCols.size > 1) return false;

  const targetCols = [...new Set([...(input.sureContractColumns ?? []), ...(input.processingColumns ?? [])])];
  const priorList = [...priorCols];
  const incomingList = [...incomingCols];
  const hasCol = (held: readonly string[], named: string): boolean => held.includes(named) || automationStudioResultHeldColumn(named, held) !== undefined;
  if (targetCols.length > 0) {
    const priorLacks = targetCols.filter((col) => !hasCol(priorList, col)).length;
    const incomingLacks = targetCols.filter((col) => !hasCol(incomingList, col)).length;
    if (incomingLacks < priorLacks) return false;
  }

  const overlap = priorList.some((col) => hasCol(incomingList, col));
  const required = targetCols.filter((col) => hasCol(priorList, col));
  const missingRequired = required.some((col) => !hasCol(incomingList, col));
  return !overlap || missingRequired;
}
