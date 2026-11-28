/** Codes only: source values and free-form error messages never become capture diagnostics. */
export function datasetCaptureIssue(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/u.test(value) || value.length > 200) throw new TypeError("capture.invalid_issue");
  return value;
}
