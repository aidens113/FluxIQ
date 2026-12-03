// What a refusal from `/api/keys` means, in words for the person. The route answers a code
// (`key.forbidden`, `key.unknown`, ...) and never a credential, so nothing here can carry one.

/** A plain sentence for the route's status and error code. Status 0 is a request that never got an answer. */
export function apiKeyProblem(status: number, code: string): string {
  if (status === 403 || code === "key.forbidden") return "Your role in this workspace does not let you manage API keys. Ask an owner or administrator.";
  if (status === 401 || code === "key.unauthorized") return "Your sign-in has ended or you no longer belong to this workspace. Sign in again, then try once more.";
  if (code === "key.unknown") return "That key is not one of yours here. Reload the page to see your keys as they are now.";
  if (code === "key.bad_enrollment" || code === "key.bad_proof" || code === "key.invalid_request") {
    return "FluxIQ could not add that key. It must be the public half of an Ed25519 key that is not already added or revoked.";
  }
  return "API keys are not available right now. Try again in a moment.";
}
