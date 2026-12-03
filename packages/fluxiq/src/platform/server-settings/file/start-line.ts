import type { ServerSettingsFile } from "./types.ts";

/** What a start prints about its settings file: "Settings file: <path> (3 values)". */
export function serverSettingsStartLine(file: ServerSettingsFile): string {
  return `Settings file: ${file.path} (${file.count} ${file.count === 1 ? "value" : "values"})`;
}
