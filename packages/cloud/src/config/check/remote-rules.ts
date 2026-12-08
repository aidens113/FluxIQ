import type { CloudConfigFile, CloudConfigIssue } from "../types.ts";

/**
 * The rules of the remote driver, run after the schema passed: the remote
 * section is required with it and refused with any other driver, so a host
 * is never named and then silently ignored.
 */
export function checkRemoteRules(file: CloudConfigFile): CloudConfigIssue[] {
  if (file.driver === "remote" && file.remote === undefined) return [{ path: "remote", message: "is required with driver \"remote\": it names the host, the account, the key and the known_hosts file" }];
  if (file.driver !== "remote" && file.remote !== undefined) return [{ path: "remote", message: `applies to driver "remote" only, not "${file.driver}"` }];
  return [];
}
