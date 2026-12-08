import { ComputeRefusal } from "../../model/index.ts";

/** The image label naming profile paths an export leaves out (caches and the like), set by the image's owner. */
export const PROFILE_EXCLUDE_LABEL = "com.fluxiq.environment.profile-exclude";

/**
 * Reads the label's value: a JSON array of paths relative to the profile folder, such as
 * `["cache", "state/tmp"]`. An absent or empty label leaves nothing out; anything else that is not such an
 * array is refused, so a mistyped label never silently exports what its owner meant to leave out.
 */
export function parseProfileExcludeLabel(value: string | undefined | null): string[] {
  if (value === undefined || value === null || value.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new ComputeRefusal("invalid-request", `The image's ${PROFILE_EXCLUDE_LABEL} label is not a JSON list of paths.`);
  }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    throw new ComputeRefusal("invalid-request", `The image's ${PROFILE_EXCLUDE_LABEL} label is not a JSON list of paths.`);
  }
  return parsed as string[];
}
