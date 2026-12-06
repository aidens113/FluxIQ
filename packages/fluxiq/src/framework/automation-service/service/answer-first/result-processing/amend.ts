import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { modelViewResultPreview } from "../../../../../runtime/model-presentation/index.ts";
import type { AutomationStudioAnswerFirstResultFeed } from "../result-feed/index.ts";
import { automationStudioAnswerFirstWithRowFilterNote } from "./filter-note.ts";

/** An explicit, evidenced amendment of automatic processing, never another blind transformation pass. */
export function automationStudioAnswerFirstAmendProcessing(result: AutomationStudioAnswerFirstResultFeed, value: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult {
  const raw = value.clear === true ? {} : value.process;
  const amended = raw === undefined ? { ok: false as const, reason: "Give process, the complete declaration, or clear: true with why describing the changed evidence or correction." }
    : result.amendProcessing(raw, typeof value.why === "string" ? value.why : undefined);
  if (!amended.ok) return { kind: "llm_evidence_tool_execution", effectApplied: false, resultCode: "result_processing.invalid", evidence: { ok: false, code: "result_processing.invalid", said: amended.reason } };
  const rows = result.rows();
  const readiness = result.readiness();
  const bound = result.boundProcessing();
  const evidence = result.evidence().processing;
  const collected = result.collected();
  const typeById = new Map([...(collected?.schema.fields ?? []), ...(rows.schema?.fields ?? [])].map((field) => [field.id, field.valueType]));
  const projected = rows.rows.map((row) => Object.fromEntries(rows.columns.filter(({ id }) => Object.hasOwn(row, id)).map(({ id }) => [id, row[id]!])));
  const group = result.port.outputGroup();
  const allPartsCaptured = readiness.state !== "missing-evidence" && group.length > 0 && group.every((step) => step.pages.length > 0 && step.pages.every((page) => page.completeCoverage === true));
  const preview = modelViewResultPreview({
    rows: projected,
    columns: rows.columns.map(({ id, label }) => ({ id, label, ...(typeById.has(id) ? { type: typeById.get(id)! } : {}) })),
    ...(evidence?.filters ? { filters: evidence.filters } : {}),
    ...(allPartsCaptured ? { completeCoverage: true } : {})
  });
  const setEvidence = bound === undefined ? undefined : withFeedbackBindings(JSON.parse(JSON.stringify(bound)) as JsonObject, result.columnAliases?.() ?? []);
  return automationStudioAnswerFirstWithRowFilterNote({
    kind: "llm_evidence_tool_execution", effectApplied: false,
    resultCode: readiness.state === "missing-evidence" ? readiness.code : "result_processing.set",
    evidence: {
      ok: readiness.state !== "missing-evidence", changed: amended.changed,
      ...(setEvidence === undefined ? {} : { set: setEvidence }),
      ...(evidence === undefined ? {} : { read: evidence.collected, leftOut: evidence.leftOut, repeats: evidence.repeats, cut: evidence.cut, kept: evidence.kept, filters: preview.filters ?? [] }),
      ...(readiness.state === "missing-evidence" ? { code: readiness.code, said: readiness.reason } : {}),
      // Where the rows hold the request's columns, when the framework placed any under other keys (t1074).
      ...(readiness.state !== "missing-evidence" && result.columnNames() ? { columns: result.columnNames()! } : {}),
      ...(preview.columnTypes.length > 0 ? { columnTypes: preview.columnTypes } : {}),
      ...(preview.coverage ? { coverage: preview.coverage } : {}),
      shown: preview.shown,
      ...(preview.rowsNotShown !== undefined ? { rowsNotShown: preview.rowsNotShown } : {}),
      ...(preview.note !== undefined ? { note: preview.note } : {}),
      rows: preview.rows,
    }
  }, value);
}

function withFeedbackBindings(bound: JsonObject, aliases: readonly { asked: string; field: string }[]): JsonObject {
  const declaration = bound.declaration;
  if (!declaration || typeof declaration !== "object" || Array.isArray(declaration)) return bound;
  const rawBindings = (declaration as JsonObject).bindings;
  if (!rawBindings || typeof rawBindings !== "object" || Array.isArray(rawBindings)) return bound;
  const bindings: JsonObject = {};
  for (const [written, target] of Object.entries(rawBindings as JsonObject)) {
    bindings[written] = typeof target === "string" && written !== target ? `${written} <- ${target}` : target;
  }
  for (const { asked, field } of aliases) {
    if (asked !== field) bindings[asked] = `${asked} <- ${field}`;
  }
  return { ...bound, declaration: { ...(declaration as JsonObject), bindings } };
}
