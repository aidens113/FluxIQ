/** Validates wire input without reading accessors or accepting owner/write-scope fields. */
export function datasetCaptureReadbackRequest(value: unknown): { projectId: string; captureId: string; cursor?: string | null; expectedRunId?: string | null } {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error();
    const fields = Object.getOwnPropertyDescriptors(value);
    for (const key of Reflect.ownKeys(fields)) {
      if (typeof key !== "string" || !["projectId", "captureId", "cursor", "expectedRunId"].includes(key) || !("value" in fields[key]!) || !fields[key]!.enumerable) throw new Error();
    }
    const projectId: unknown = fields.projectId?.value;
    const captureId: unknown = fields.captureId?.value;
    if (!identifier(projectId) || !identifier(captureId)) throw new Error();
    const result: { projectId: string; captureId: string; cursor?: string | null; expectedRunId?: string | null } = { projectId, captureId };
    if (fields.cursor) {
      const cursor: unknown = fields.cursor.value;
      if (cursor !== null && (typeof cursor !== "string" || cursor.length === 0 || cursor.length > 4096)) throw new Error();
      result.cursor = cursor;
    }
    if (fields.expectedRunId) {
      const runId: unknown = fields.expectedRunId.value;
      if (runId !== null && !identifier(runId)) throw new Error();
      result.expectedRunId = runId;
    }
    return result;
  } catch { throw new Error("capture.invalid_readback_request"); }
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) && value !== "." && value !== "..";
}
