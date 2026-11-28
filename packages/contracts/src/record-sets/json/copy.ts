import type { JsonObject, JsonValue } from "../../core.ts";
import { isPlainRecord } from "../is-plain-record.ts";

/** A fresh JSON tree, without a depth/size ceiling; cycles, sparse arrays and non-JSON values are refused. */
export function copyAutomationStudioRecordJson(value: unknown): JsonValue | undefined {
  type Parent = JsonObject | JsonValue[];
  type Task = { value: unknown; parent: Parent; key: string } | { exit: object };
  const root: JsonObject = {};
  const active = new WeakSet<object>();
  const pending: Task[] = [{ value, parent: root, key: "value" }];
  while (pending.length) {
    const task = pending.pop()!;
    if ("exit" in task) {
      active.delete(task.exit);
      continue;
    }
    const current = task.value;
    let copied: JsonValue;
    if (current === null || typeof current === "string" || typeof current === "boolean") copied = current;
    else if (typeof current === "number" && Number.isFinite(current)) copied = current;
    else if (typeof current === "object" && current !== null) {
      if (active.has(current) || !Array.isArray(current) && !isPlainRecord(current)) return undefined;
      active.add(current);
      pending.push({ exit: current });
      if (Array.isArray(current)) {
        copied = new Array<JsonValue>(current.length);
        for (let index = current.length - 1; index >= 0; index -= 1) {
          if (!Object.hasOwn(current, index)) return undefined;
          pending.push({ value: current[index], parent: copied, key: String(index) });
        }
      } else {
        copied = {};
        for (const key of Object.keys(current).reverse()) pending.push({ value: (current as Record<string, unknown>)[key], parent: copied, key });
      }
    } else return undefined;
    Object.defineProperty(task.parent, task.key, { value: copied, enumerable: true, writable: true, configurable: true });
  }
  return root.value;
}
