import { copyAutomationStudioRecordJson } from "../record-sets/json/index.ts";

/** A copy of a JSON value that shares nothing with it, however deep it nests; anything that is not JSON is copied, or refused, as `structuredClone` does. */
export function jsonCopy<Value>(value: Value): Value {
  const copy = copyAutomationStudioRecordJson(value);
  return copy === undefined ? structuredClone(value) : (copy as Value);
}
