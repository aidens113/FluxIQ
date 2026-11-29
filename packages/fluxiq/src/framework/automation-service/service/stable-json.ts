// Deterministic JSON for digests: object keys sorted, arrays in order. Shared
// by the service facade and the collaborators that hash documents.
import { serializeAutomationStudioRecordJson } from "@fluxiq/contracts/records";

export function stableJson(value: unknown): string {
  return serializeAutomationStudioRecordJson(value, true, { compareKeys: (left, right) => left.localeCompare(right), legacyStable: true });
}
