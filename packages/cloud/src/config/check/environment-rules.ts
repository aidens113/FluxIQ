import type { CloudConfigFile, CloudConfigIssue } from "../types.ts";

/**
 * The rules of dedicated (cloud) browsers, run after the schema passed.
 * Core's docker driver creates each runner through the engine's socket, so
 * Core's container holds that engine: on a service that is a rehearsal's
 * shape only (production gives each environment its own virtual machine),
 * and admission is what allocates one, so a service needs a plan that sells
 * one. A self-hosted server is one company's own machine, whose operator
 * chooses to let Core run its browsers there.
 */
export function checkEnvironmentRules(file: CloudConfigFile): CloudConfigIssue[] {
  if (file.environments === undefined) return [];
  if ((file.mode ?? "service") === "self-hosted") return [];
  const issues: CloudConfigIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  if (file.profile !== "local") add("environments", "runs on a service only in a rehearsal (the local profile): a service in production gives each environment its own virtual machine");
  const dedicated = Object.values(file.billing?.plans ?? {}).some((plan) => plan.grants.some((grant) => grant.allocation === "dedicated"));
  if (!dedicated) add("environments", "needs billing with a plan that grants a dedicated browser: admission is what allocates one");
  return issues;
}
