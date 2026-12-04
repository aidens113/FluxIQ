import { environmentNodeParamSites, environmentParamAt, environmentParamsWith, type EnvironmentAction, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import { environmentViewNodes } from "../../../runtime/environment-nodes/index.ts";

/**
 * The secret inputs of a call: every value of it but its targets, where one of
 * the targets marks an attribute secret, as a recorded act on such a target is
 * read (`../recording/`). `parameters` are the call's as its client is sent them,
 * each target as the ref of a node of `view`.
 */
export function environmentGivenSecrets(action: EnvironmentAction, parameters: JsonObject, view: EnvironmentView): unknown[] {
  const paths = environmentNodeParamSites(action, parameters).map(({ path }) => path);
  const refs = new Set(paths.map((path) => environmentParamAt(parameters, path)));
  if (!environmentViewNodes(view).some((node) => refs.has(node.ref) && marksSecret(node.secret))) return [];
  return Object.values(environmentParamsWith(parameters, Object.fromEntries(paths.map((path) => [path, undefined]))));
}

function marksSecret(secret: unknown): boolean {
  return secret !== undefined && (!Array.isArray(secret) || secret.length > 0);
}
