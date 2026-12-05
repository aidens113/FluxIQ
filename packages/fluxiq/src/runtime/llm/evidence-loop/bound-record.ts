// The step of a call that ran with values its bindings resolved to keeps the bindings (t1144).
//
// A call that runs now may carry a binding: an input of the run, or what an
// earlier step answered (`../../flow-authoring/draft/run-now-bindings.ts`). The
// host is sent the values, and answers with the call it ran as it ran it: its
// `input`, and its `ranWith`, which the Flow is written from
// (`../node-tools/draft-step.ts`). Each holds the value where the model wrote
// the binding, so the step would keep the first run's value, which is what the
// binding is there to prevent.
//
// So at every path the model's parameters hold a binding, the binding is put
// back in both, whatever the host made of the value there; nothing else the
// host answered changes. The draft then shows the step as the model wrote it,
// and the Flow resolves each binding where it runs, against that run.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { isAutomationNodeParameterStateBinding } from "../../../framework/automation-service/nodes/index.ts";

/** Where a node call keeps its parameters. */
const PARAMETERS_KEY = "parameters";
/** How deep a value is searched: as far as the executor resolves a binding. */
const MAXIMUM_DEPTH = 16;

/** The call record with the bindings of `bound` (the call as the model wrote it) put back where they sit (header). */
export function automationStudioLlmEvidenceBoundRecord<Record extends { input: JsonObject; ranWith?: JsonObject | undefined }>(record: Record, bound: JsonObject): Record {
  const parameters = bound[PARAMETERS_KEY];
  if (!isObject(parameters)) return record;
  const bindings: { path: string[]; binding: JsonValue }[] = [];
  collect(parameters, [], bindings, 0);
  if (!bindings.length) return record;
  return {
    ...record,
    input: withBindings(record.input, bindings),
    ...(record.ranWith === undefined ? {} : { ranWith: withBindings(record.ranWith, bindings) })
  };
}

function withBindings(call: JsonObject, bindings: readonly { path: string[]; binding: JsonValue }[]): JsonObject {
  const parameters = call[PARAMETERS_KEY];
  if (!isObject(parameters)) return call;
  let next: JsonValue = parameters;
  for (const { path, binding } of bindings) next = put(next, path, binding);
  return { ...call, [PARAMETERS_KEY]: next };
}

/** `value` with `binding` at `path`; a path the host's call does not hold leaves it as it was. */
function put(value: JsonValue, path: readonly string[], binding: JsonValue): JsonValue {
  const [head, ...rest] = path;
  if (head === undefined) return structuredClone(binding);
  if (Array.isArray(value)) {
    const index = Number(head);
    if (!Number.isInteger(index) || index < 0 || index >= value.length) return value;
    const copy = [...value];
    copy[index] = put(value[index]!, rest, binding);
    return copy;
  }
  if (!isObject(value) || !Object.hasOwn(value, head)) return value;
  return { ...value, [head]: put(value[head]!, rest, binding) };
}

function collect(value: JsonValue, path: string[], found: { path: string[]; binding: JsonValue }[], depth: number): void {
  if (depth > MAXIMUM_DEPTH || value === null || typeof value !== "object") return;
  if (isAutomationNodeParameterStateBinding(value)) {
    found.push({ path, binding: value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collect(item, [...path, String(index)], found, depth + 1));
    return;
  }
  for (const [key, item] of Object.entries(value)) collect(item, [...path, key], found, depth + 1);
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
