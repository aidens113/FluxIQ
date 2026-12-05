export type RequestedProjectIdResult =
  | { ok: true; projectId?: string }
  | { ok: false; code: "recording.project_context_mismatch"; message: string };

/**
 * Validates an optional client-supplied `projectId`.
 * Omitted or `null` resolves to `{ ok: true }` (default/home project); empty, whitespace-only, or non-string values fail closed.
 */
export function parseRequestedProjectId(value: unknown): RequestedProjectIdResult {
  if (value === undefined || value === null) return { ok: true };
  if (typeof value !== "string" || value.trim() === "") {
    return {
      ok: false,
      code: "recording.project_context_mismatch",
      message: "Recording projectId must be a non-empty string when supplied."
    };
  }
  return { ok: true, projectId: value };
}
