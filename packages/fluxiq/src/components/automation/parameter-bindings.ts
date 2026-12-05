import type { JsonValue } from "../../core/index.ts";
import type { AutomationNodeParameterStateBinding } from "./contracts.ts";

/**
 * How far below a parameter value resolution descends. A node that carries a
 * payload -- `builtin.policy.action` holds an output's arguments under its
 * `parameters` object -- puts every one of its real values below the top
 * level, so resolution has to reach them. The bound sits far above any real
 * document; it is here so a pathological or self-referential value costs
 * bounded time instead of exhausting the stack. A binding below it is left
 * untouched rather than resolved.
 */
const MAXIMUM_PARAMETER_VALUE_DEPTH = 16;

type ParameterResolutionScope = {
  state: Record<string, JsonValue>;
  missingPaths: string[];
  /** Values on the current descent path, so a cycle stops instead of repeating. */
  ancestors: Set<object>;
  observe?: ((binding: { parameterPath: readonly string[]; holder: object; key: string; segments: readonly string[] }) => void) | undefined;
};

type ResolvedParameterValue = { present: true; value: JsonValue } | { present: false };

export function automationNodeStateBinding(path: string, fallback?: JsonValue): AutomationNodeParameterStateBinding {
  return { $state: { path, ...(fallback !== undefined ? { fallback } : {}) } };
}

/**
 * The first segment of a state path that names another node of the same graph
 * by its key, rather than a key of run state: `$node.<key>.<output>[.<field>]`
 * (P5, t270). A Flow assembled from a draft names its nodes `s1`, `s2`, ... by
 * where they sit, and only the stored Flow knows the id each became, so the
 * executor resolves the key to that id when the node runs
 * (`../runtime/executor/node-inputs.ts`). No run state is ever keyed
 * under it, so a reference nothing resolved is reported missing, never read.
 */
export const AUTOMATION_NODE_OUTPUT_REFERENCE_ROOT = "$node";

/** A node-output reference's key and the rest of its path, or nothing when the path is not one. */
export function automationNodeOutputReference(path: string): { key: string; rest: string } | undefined {
  const segments = path.split(".");
  if (segments.length < 3 || segments[0] !== AUTOMATION_NODE_OUTPUT_REFERENCE_ROOT || segments.some((segment) => !segment)) return undefined;
  return { key: segments[1]!, rest: segments.slice(2).join(".") };
}

/**
 * The value with the path of every state binding in it rewritten by `rewrite`,
 * at any depth resolution reaches; a path it answers nothing for, and a
 * binding's fallback, are kept. A value it changes nothing in comes back as
 * it was, so a caller can tell by identity that nothing was rewritten.
 */
export function rewriteAutomationNodeStatePaths<Value extends JsonValue>(value: Value, rewrite: (path: string) => string | undefined): Value {
  return rewritePaths(value, rewrite, 0) as Value;
}

function rewritePaths(value: JsonValue, rewrite: (path: string) => string | undefined, depth: number): JsonValue {
  if (isAutomationNodeParameterStateBinding(value)) {
    const path = rewrite(value.$state.path);
    return path === undefined || path === value.$state.path ? value : { ...value, $state: { ...value.$state, path } } as JsonValue;
  }
  if (!value || typeof value !== "object" || depth >= MAXIMUM_PARAMETER_VALUE_DEPTH) return value;
  let changed = false;
  if (Array.isArray(value)) {
    const items = value.map((item) => {
      const next = rewritePaths(item, rewrite, depth + 1);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? items : value;
  }
  const record: Record<string, JsonValue> = {};
  for (const [key, item] of Object.entries(value)) {
    const next = rewritePaths(item, rewrite, depth + 1);
    if (next !== item) changed = true;
    record[key] = next;
  }
  return changed ? record : value;
}

export function isAutomationNodeParameterStateBinding(value: unknown): value is AutomationNodeParameterStateBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = (value as Record<string, unknown>).$state;
  return Boolean(state && typeof state === "object" && !Array.isArray(state) && typeof (state as Record<string, unknown>).path === "string");
}

/**
 * Resolves every state binding a node's parameter values carry, at the top
 * level and inside the objects and arrays below it. A binding whose path is
 * unavailable takes its retained fallback; without one the path is reported in
 * `missingPaths` and the value is left out, at any depth, so an unresolved
 * binding never degrades into a value the node would act on.
 */
export function resolveAutomationNodeParameterValues(
  parameterValues: Record<string, JsonValue>,
  state: Record<string, JsonValue>,
  observe?: ParameterResolutionScope["observe"]
): { values: Record<string, JsonValue>; missingPaths: string[] } {
  const scope: ParameterResolutionScope = { state, missingPaths: [], ancestors: new Set<object>([parameterValues]), observe };
  const values: Record<string, JsonValue> = {};
  for (const [parameterId, value] of Object.entries(parameterValues)) {
    const resolved = resolveParameterValue(value, scope, 0, [parameterId]);
    if (resolved.present) values[parameterId] = resolved.value;
  }
  return { values, missingPaths: scope.missingPaths };
}

function resolveParameterValue(value: JsonValue, scope: ParameterResolutionScope, depth: number, parameterPath: readonly string[]): ResolvedParameterValue {
  if (isAutomationNodeParameterStateBinding(value)) {
    // What state supplies is a value, never another binding: a resolved result
    // is not walked again, so state data cannot name a further path to read.
    const resolved = readAutomationStatePath(scope.state, value.$state.path);
    if (resolved.found) {
      scope.observe?.({ parameterPath, holder: resolved.holder, key: resolved.key, segments: resolved.segments });
      return { present: true, value: resolved.value };
    }
    if (value.$state.fallback !== undefined) return { present: true, value: value.$state.fallback };
    scope.missingPaths.push(value.$state.path);
    return { present: false };
  }
  if (!value || typeof value !== "object") return { present: true, value };
  if (depth >= MAXIMUM_PARAMETER_VALUE_DEPTH || scope.ancestors.has(value)) return { present: true, value };
  scope.ancestors.add(value);
  const descended = Array.isArray(value)
    ? resolveParameterArray(value, scope, depth + 1, parameterPath)
    : resolveNestedParameterRecord(value, scope, depth + 1, parameterPath);
  scope.ancestors.delete(value);
  return { present: true, value: descended };
}

function resolveParameterArray(values: JsonValue[], scope: ParameterResolutionScope, depth: number, parameterPath: readonly string[]): JsonValue[] {
  let changed = false;
  const resolved = values.map((element, index) => {
    const item = resolveParameterValue(element, scope, depth, [...parameterPath, String(index)]);
    // Position is part of an array's shape, so an unresolved element keeps its
    // place instead of renumbering the elements after it. The node still fails:
    // the path is already in `missingPaths`.
    if (!item.present) return element;
    if (item.value !== element) changed = true;
    return item.value;
  });
  return changed ? resolved : values;
}

function resolveNestedParameterRecord(record: Record<string, JsonValue>, scope: ParameterResolutionScope, depth: number, parameterPath: readonly string[]): Record<string, JsonValue> {
  let changed = false;
  const resolved: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(record)) {
    const item = resolveParameterValue(value, scope, depth, [...parameterPath, key]);
    if (!item.present) {
      changed = true;
      continue;
    }
    if (item.value !== value) changed = true;
    resolved[key] = item.value;
  }
  // A subtree that resolved nothing is handed back as it arrived, so resolution
  // never rewrites a payload it did not change.
  return changed ? resolved : record;
}

type StatePathReading = { found: true; value: JsonValue; holder: object; key: string; segments: readonly string[] } | { found: false };

function readAutomationStatePath(state: Record<string, JsonValue>, path: string): StatePathReading {
  const normalizedPath = path.trim();
  if (!normalizedPath) return { found: false };
  const candidates: unknown[] = [state, state.state];
  for (const candidate of candidates) {
    const direct = readRecordPath(candidate, normalizedPath);
    if (direct.found) return direct;
    const snapshot = readStateSnapshotPath(candidate, normalizedPath);
    if (snapshot.found) return snapshot;
  }
  return { found: false };
}

/**
 * A key the path names exactly wins. Otherwise the path starts at an own key
 * of the record, tried from its longest dotted prefix down to its first
 * segment, and walks the rest. Node outputs are kept under
 * `${nodeId}.${outputId}`, and a recorded node's id holds dots of its own, so
 * the key a path starts with can hold dots too. A shorter prefix is tried only
 * when the rest of the path is not under a longer one.
 */
function readRecordPath(value: unknown, path: string): StatePathReading {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { found: false };
  const record = value as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(record, path)) return jsonValueResult(record[path], record, path, []);
  const segments = path.split(".");
  for (let length = segments.length - 1; length >= 1; length -= 1) {
    const key = segments.slice(0, length).join(".");
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const found = readSegments(record[key], segments.slice(length));
    if (found.found) return { ...found, holder: record, key, segments: segments.slice(length) };
  }
  return { found: false };
}

/**
 * Walks the rest of a path: a record by its field's name, a list by a row's
 * number from 0 (`0`, never `00` or `-1`), as a data output's `resultPath` is
 * walked (`../../engine/automation/node-execution/result-path-outputs.ts`). So
 * a step reads one field of the first row an earlier step answered
 * (`$node.s2.rows.0.code`), and a run whose lookup answers another row reads
 * that one; a row the list does not have is not found, never another row.
 */
function readSegments(root: unknown, segments: readonly string[]): StatePathReading {
  let current = root;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!ROW_NUMBER.test(segment) || Number(segment) >= current.length) return { found: false };
      current = current[Number(segment)];
      continue;
    }
    if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, segment)) return { found: false };
    current = (current as Record<string, unknown>)[segment];
  }
  return jsonValueResult(current, root as object, "", segments);
}

/** A row of a list, by its number from 0, as a path segment writes it. */
const ROW_NUMBER = /^(?:0|[1-9][0-9]{0,8})$/u;

function readStateSnapshotPath(value: unknown, path: string): StatePathReading {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { found: false };
  const namespaces = (value as Record<string, unknown>).namespaces;
  if (!namespaces || typeof namespaces !== "object" || Array.isArray(namespaces)) return { found: false };
  const separator = path.indexOf(".");
  if (separator < 1) return { found: false };
  const namespace = (namespaces as Record<string, unknown>)[path.slice(0, separator)];
  if (!namespace || typeof namespace !== "object" || Array.isArray(namespace)) return { found: false };
  const namespaceValues = (namespace as Record<string, unknown>).values;
  const stateValue = readRecordPath(namespaceValues, path.slice(separator + 1));
  if (!stateValue.found) return stateValue;
  if (stateValue.value && typeof stateValue.value === "object" && !Array.isArray(stateValue.value) && Object.prototype.hasOwnProperty.call(stateValue.value, "value")) {
    return jsonValueResult((stateValue.value as Record<string, unknown>).value, stateValue.holder, stateValue.key, [...stateValue.segments, "value"]);
  }
  return stateValue;
}

function jsonValueResult(value: unknown, holder: object, key: string, segments: readonly string[]): StatePathReading {
  if (value === undefined || typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") return { found: false };
  return { found: true, value: value as JsonValue, holder, key, segments };
}
