import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { automationStudioFlowDraftStoredBindingKind, automationStudioFlowDraftTranslateBindings } from "../../../../runtime/flow-authoring/draft/index.ts";

/** The key a row node holds its record under (`EnvironmentRowNode`): no field of a row, so a binding never reaches the record inside one. */
const ROW_NODE_KEY = "rowNode";

/**
 * The one binding a node parameter may hold, as the Flow keeps it: a field of
 * the row a repeat is on, written `{"$row": <field>}` or already stored as the
 * state binding Core makes of it. Undefined for anything else. A fallback, an
 * input's test value and an earlier step's output are refused with the rest:
 * each could hold a node the model wrote out itself, and a model names a node
 * only by an id it was shown.
 */
export function environmentRowBinding(value: JsonValue | undefined): JsonObject | undefined {
  if (value === undefined) return undefined;
  const translated = automationStudioFlowDraftTranslateBindings({ value });
  const binding = translated.refused.length > 0 ? undefined : translated.parameters.value;
  const stored = automationStudioFlowDraftStoredBindingKind(binding);
  if (stored?.kind !== "row" || stored.field === ROW_NODE_KEY) return undefined;
  const kept = binding as { $state: JsonObject };
  return Object.keys(kept).length === 1 && Object.keys(kept.$state).length === 1 ? kept : undefined;
}
