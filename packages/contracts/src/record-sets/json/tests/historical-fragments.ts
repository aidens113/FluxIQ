// Frozen copy of automationStudioRecordJsonFragments as it stood before the resumable walker (Core bbc147e95).
// The byte-identity oracle for tests/fragments.test.ts; never imported by source.
import { isPlainRecord } from "../../is-plain-record.ts";
import type { AutomationStudioRecordJsonFormatting } from "../formatting.ts";

/** Iterative JSON encoding, optionally with canonical key order; no recursive whole-value copying. */
export function* historicalRecordJsonFragments(value: unknown, canonical = false, formatting: AutomationStudioRecordJsonFormatting = {}): Generator<string> {
  type Task = { value: unknown } | { text: string } | { exit: object };
  const active = new WeakSet<object>();
  const pending: Task[] = [{ value }];
  while (pending.length) {
    const task = pending.pop()!;
    if ("text" in task) {
      yield task.text;
      continue;
    }
    if ("exit" in task) {
      active.delete(task.exit);
      continue;
    }
    const current = task.value;
    if (formatting.legacyStable && (current === undefined || typeof current === "function" || typeof current === "symbol" || typeof current === "bigint" || typeof current === "number" && !Number.isFinite(current))) {
      yield JSON.stringify(current) ?? "null";
      continue;
    }
    if (current === null || typeof current === "string" || typeof current === "boolean" || typeof current === "number" && Number.isFinite(current)) {
      yield JSON.stringify(current);
      continue;
    }
    if (!current || typeof current !== "object" || active.has(current) || !formatting.legacyStable && !Array.isArray(current) && !isPlainRecord(current)) throw new Error("records.invalid_json");
    active.add(current);
    pending.push({ exit: current });
    if (Array.isArray(current)) {
      pending.push({ text: "]" });
      for (let index = current.length - 1; index >= 0; index -= 1) {
        if (!formatting.legacyStable || index in current) pending.push({ value: formatting.legacyStable ? current[index] : Object.hasOwn(current, index) ? current[index] ?? null : null });
        if (index > 0) pending.push({ text: "," });
      }
      yield "[";
    } else {
      const keys = Object.keys(current).filter((key) => formatting.legacyStable || (current as Record<string, unknown>)[key] !== undefined);
      if (canonical) keys.sort(formatting.compareKeys);
      pending.push({ text: "}" });
      for (let index = keys.length - 1; index >= 0; index -= 1) {
        const key = keys[index]!;
        pending.push({ value: (current as Record<string, unknown>)[key] });
        pending.push({ text: `${JSON.stringify(key)}:` });
        if (index > 0) pending.push({ text: "," });
      }
      yield "{";
    }
  }
}
