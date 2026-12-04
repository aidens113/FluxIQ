import type { JsonValue } from "../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import { getAutomationNodeDefinition } from "../../../components/automation/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../index.ts";
import { automationStudioRuntimeRepeatCycleInputs } from "./cycle-inputs.ts";
import type { AutomationStudioRunState } from "../index.ts";
import { automationStudioRuntimeRepeatDigest } from "../../../runtime/repeat/index.ts";
import { automationStudioRuntimeRepeatExecutionKind } from "../../../runtime/repeat/index.ts";
import type { AutomationStudioRuntimeRepeatEvidence } from "../../../runtime/repeat/index.ts";
import { createAutomationStudioDatasetCaptureDigest } from "@fluxiq/contracts/dataset-capture-digest";
import { automationStudioRecordJsonFragments } from "@fluxiq/contracts/records";

const immutableDigests = new WeakMap<object, string>();
const immutableJson = new WeakSet<object>();
const heldLists = new WeakMap<object, unknown>();

/** Verify deep immutability once; a shallow frozen collection cannot hide mutable dependencies. */
function immutableDigest(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || !Object.isFrozen(value)) return undefined;
  const known = immutableDigests.get(value);
  if (known !== undefined) return known;
  const result = plainJsonDigest(value, true);
  if (result !== undefined) immutableDigests.set(value, result);
  return result;
}

/** The digest of plain JSON, read whole and once, or nothing for anything else. `frozen` also asks that none of it can change. */
function plainJsonDigest(value: object, frozen: boolean): string | undefined {
  const active = new WeakSet<object>();
  const checked: object[] = [];
  const pending: Array<{ value: unknown } | { leave: object }> = [{ value }];
  while (pending.length) {
    const task = pending.pop()!;
    if ("leave" in task) {
      active.delete(task.leave);
      continue;
    }
    const item = task.value;
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item)) continue;
    if (!item || typeof item !== "object" || active.has(item) || frozen && !Object.isFrozen(item)) return undefined;
    if (immutableJson.has(item)) continue;
    const array = Array.isArray(item);
    const prototype = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return undefined;
    const keys = Reflect.ownKeys(item);
    if (keys.some(key => typeof key !== "string")) return undefined;
    const fields = keys.filter((key): key is string => typeof key === "string" && (!array || key !== "length"));
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (fields.some(key => !descriptors[key]!.enumerable || !Object.hasOwn(descriptors[key]!, "value"))) return undefined;
    if (array && (fields.length !== item.length || fields.some(key => !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= item.length))) return undefined;
    active.add(item);
    checked.push(item);
    pending.push({ leave: item });
    for (const key of fields) pending.push({ value: descriptors[key]!.value });
  }
  const digest = createAutomationStudioDatasetCaptureDigest();
  const encoder = new TextEncoder();
  for (const fragment of automationStudioRecordJsonFragments(value, true)) digest.update(encoder.encode(fragment));
  if (frozen) {
    for (const item of checked) immutableJson.add(item);
  }
  return digest.digestHex();
}

/**
 * The list a For Each holds. It is one list for as long as the loop goes over
 * it, and all a pass takes from it is the item at the place the run kept, which
 * the checkpoint tells apart by that place and by the item wired into the body.
 * So it is read once, for the list the loop holds, and every later pass has the
 * same answer for the same list: a pass costs what its own item costs, however
 * long the list. A list that is not plain JSON is read as before.
 */
function heldList(items: readonly JsonValue[]): unknown {
  const known = heldLists.get(items);
  if (known !== undefined) return known;
  const frozen = immutableDigest(items);
  const whole = frozen === undefined ? plainJsonDigest(items, false) : undefined;
  const read = frozen !== undefined ? { present: true, immutableJson: frozen } : whole !== undefined ? { present: true, heldList: whole } : { present: true, value: items };
  heldLists.set(items, read);
  return read;
}

/** Actual cycle dependencies, never the merged bag of earlier output/receipt/capture metadata. */
export function automationStudioRuntimeRepeatCheckpoint(flow: AutomationStudioFlowDocument, nodes: readonly AutomationStudioFlowNode[], values: Record<string, JsonValue>, options: AutomationStudioGraphExecutionOptions, state: AutomationStudioRunState): AutomationStudioRuntimeRepeatEvidence<string> {
  try {
    const inputsOf = automationStudioRuntimeRepeatCycleInputs(flow, values, options, state.variables);
    const dependencies: unknown[] = [];
    for (const node of nodes) {
      const parameters = automationStudioRuntimeRepeatDigest(node.parameterValues ?? {});
      if (parameters.kind === "unavailable") return parameters;
      const resolved = inputsOf.parameters(node);
      if (resolved.missingPaths.length) return { kind: "unavailable", reason: "missing" };
      const definition = getAutomationNodeDefinition(node.definitionId);
      if ((definition?.id === "builtin.data.get-variable" || definition?.id === "builtin.data.set-variable") && typeof resolved.values.name !== "string") return { kind: "unavailable", reason: "unsupported" };
      const iteration = definition?.id === "builtin.control.for-each" ? state.loops.get(node.id) : undefined;
      const inputs = automationStudioRuntimeRepeatExecutionKind(definition) === "transparent"
        ? Object.fromEntries((definition?.inputs ?? []).map(port => [port.id, port.id === "items" && iteration ? heldList(iteration.items) : constantInput(inputsOf, node, port.id) ?? present(inputsOf.port(node.id, port.id))]))
        : { ...(options.inputs ?? {}), ...inputsOf.wired(node.id) };
      const variable = definition?.id === "builtin.data.get-variable" || definition?.id === "builtin.data.set-variable"
        ? typeof resolved.values.name === "string" ? present(state.variables.get(resolved.values.name.trim())) : { present: false }
        : null;
      dependencies.push([node.id, node.definitionId, resolved.values, inputs, variable]);
    }
    const loops = [...state.loops].map(([id, iteration]) => [id, iteration.index]).sort((left, right) => String(left[0]).localeCompare(String(right[0])));
    return automationStudioRuntimeRepeatDigest({ dependencies, loops });
  } catch {
    return { kind: "unavailable", reason: "unreadable" };
  }
}

function present(value: JsonValue | undefined): unknown {
  if (value === undefined) return { present: false };
  const digest = immutableDigest(value);
  return digest === undefined ? { present: true, value } : { present: true, immutableJson: digest };
}

// A canonical Constant's value is its resolved literal, not a changing cache slot
// initialized on the first turn. Feedback/math/opaque outputs are never substituted.
function constantInput(inputsOf: ReturnType<typeof automationStudioRuntimeRepeatCycleInputs>, node: AutomationStudioFlowNode, port: string): unknown {
  const edge = inputsOf.edge(node.id, port);
  if (edge?.sourcePortId !== "value") return undefined;
  const source = inputsOf.node(edge.sourceNodeId);
  if (!source || source.definitionId !== "builtin.data.constant" || automationStudioRuntimeRepeatExecutionKind(getAutomationNodeDefinition(source.definitionId)) !== "transparent") return undefined;
  if (automationStudioRuntimeRepeatDigest(source.parameterValues ?? {}).kind === "unavailable") throw new Error("runtime_repeat.unproven_dependency");
  const resolved = inputsOf.parameters(source);
  if (resolved.missingPaths.length) throw new Error("runtime_repeat.unproven_dependency");
  return { constant: source.id, value: resolved.values.value ?? null };
}
