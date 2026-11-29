import { createHash } from "node:crypto";
import { automationStudioRecordJsonFragments, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";

/** Private exact-retry identity, including the original declaration and safe row payload, never raw excluded values. */
export function automationStudioRunDatasetBatchReceipt(input: { schema: unknown; process: unknown; rows: readonly string[]; label: string | null; nodeId: string; attemptId: string; invalidCount: number; truncated: boolean; evidence: unknown; source?: AutomationStudioRecordSourceLineage | undefined }): string {
  const digest = createHash("sha256");
  const declaration: Record<string, unknown> = { ...input };
  digest.update("{");
  let first = true;
  for (const key of Object.keys(declaration).filter((key) => declaration[key] !== undefined).sort()) {
    if (!first) digest.update(",");
    first = false;
    digest.update(`${JSON.stringify(key)}:`);
    if (key === "rows") {
      digest.update("[");
      for (let index = 0; index < input.rows.length; index += 1) {
        if (index) digest.update(",");
        for (const part of automationStudioRecordJsonFragments(JSON.parse(input.rows[index]!), true)) digest.update(part);
      }
      digest.update("]");
    } else {
      for (const part of automationStudioRecordJsonFragments(declaration[key], true)) digest.update(part);
    }
  }
  digest.update("}");
  return `sha256:${digest.digest("hex")}`;
}
