import { readFileSync } from "node:fs";
import { ServerSettingsFileError } from "./file-error.ts";
import type { ServerSettingsFileNamed } from "./named.ts";
import { parseServerSettingsFile } from "./parse.ts";
import type { ServerSettingsFile } from "./types.ts";

/**
 * Reads and checks the settings file a host was given. A host loads it once, when it starts, and
 * gives it to every instance it opens: a change takes a restart. A missing, unreadable or wrong
 * file is a `ServerSettingsFileError`, and the host does not start.
 */
export function loadServerSettingsFile(named: ServerSettingsFileNamed): ServerSettingsFile {
  let text: string;
  try {
    text = readFileSync(named.path, "utf8");
  } catch (error) {
    throw new ServerSettingsFileError(named.path, [{ problem: unreadable((error as NodeJS.ErrnoException).code, named.namedBy) }]);
  }
  return parseServerSettingsFile(text, named.path);
}

function unreadable(code: string | undefined, namedBy: string): string {
  if (code === "ENOENT" || code === "ENOTDIR") return `there is no settings file here. ${namedBy} names it; give it a file that exists, or leave it out.`;
  if (code === "EISDIR") return `is a folder. ${namedBy} must name the settings file itself.`;
  return `the settings file could not be read${code === undefined ? "" : ` (${code})`}. ${namedBy} names it.`;
}
