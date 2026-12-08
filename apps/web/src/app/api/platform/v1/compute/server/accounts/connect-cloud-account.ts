import type { ComputeProviderKind } from "fluxiq/platform";
import { answer } from "../answer";
import { invalid } from "../invalid";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

const PROVIDERS: readonly string[] = ["aws", "gcp", "azure"];

/**
 * Starts connecting a cloud account (`{ provider, name, method: "role" }`, or `method: "access-key"` with
 * `accessKey: { id, secret }` on an install outside the provider's cloud). The answer is where the person goes to
 * create the role, never the key: the secret is handed to the service and appears in no answer.
 */
export async function connectCloudAccount(deps: ComputeRouteDeps, body: Record<string, unknown>): Promise<ComputeRouteAnswer> {
  const { provider, name, method, accessKey } = body;
  if (typeof provider !== "string" || !PROVIDERS.includes(provider)) return invalid("Choose a cloud: aws, gcp or azure.");
  if (typeof name !== "string" || name.trim().length < 1 || name.length > 80) return invalid("Give the account a name of up to 80 characters.");
  if (method !== "role" && method !== "access-key") return invalid("Choose how to connect: role or access-key.");
  let key: { id: string; secret: string } | undefined;
  if (method === "access-key") {
    const candidate = typeof accessKey === "object" && accessKey !== null ? accessKey as Record<string, unknown> : null;
    if (candidate === null || typeof candidate.id !== "string" || typeof candidate.secret !== "string" || candidate.id === "" || candidate.secret === "" || candidate.id.length > 256 || candidate.secret.length > 1024) {
      return invalid("An access key needs its id and its secret.");
    }
    key = { id: candidate.id, secret: candidate.secret };
  } else if (accessKey !== undefined) {
    return invalid("Send an access key only with the access-key method.");
  }
  const started = await deps.service.startCloudAccount(deps.scope, { provider: provider as ComputeProviderKind, name: name.trim(), method, ...(key === undefined ? {} : { accessKey: key }), operationId: deps.operationId });
  return answer({ cloudAccountId: started.cloudAccountId, externalId: started.externalId, templateUrl: started.templateUrl }, 201);
}
