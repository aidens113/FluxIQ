/** Actual-run filtering only; no caller label grants ownership or write scope. */
export function datasetCaptureInventoryRequest(value: unknown): { projectId: string; afterCheckpoint?: string | null; runId?: string | null; cursor?: string | null } {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error();
    const fields = Object.getOwnPropertyDescriptors(value);
    for (const key of Reflect.ownKeys(fields)) if (typeof key !== "string" || !["projectId", "afterCheckpoint", "runId", "cursor"].includes(key) || !("value" in fields[key]!) || !fields[key]!.enumerable) throw new Error();
    const projectId: unknown = fields.projectId?.value;
    if (!identifier(projectId)) throw new Error();
    const result: { projectId: string; afterCheckpoint?: string | null; runId?: string | null; cursor?: string | null } = { projectId };
    for (const key of ["afterCheckpoint", "cursor"] as const) if (fields[key]) {
      const token: unknown = fields[key]!.value;
      if (token !== null && (typeof token !== "string" || token.length === 0 || token.length > 4096)) throw new Error();
      result[key] = token;
    }
    if (fields.runId) {
      const runId: unknown = fields.runId.value;
      if (runId !== null && !identifier(runId)) throw new Error();
      result.runId = runId;
    }
    return result;
  } catch { throw new Error("capture.invalid_inventory_request"); }
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) && value !== "." && value !== "..";
}
