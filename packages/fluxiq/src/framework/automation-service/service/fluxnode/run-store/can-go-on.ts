import type { FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";

/** A run with no result yet, or one whose result holds a resume handle, can still be gone on with. */
export function fluxNodeRunCanGoOn(record: { result?: Pick<FluxNodeRunResult, "resumeHandle"> | undefined }): boolean {
  return record.result === undefined || record.result.resumeHandle !== undefined;
}
