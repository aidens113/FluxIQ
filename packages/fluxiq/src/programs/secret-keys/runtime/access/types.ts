import type { SecretKeySummary } from "../../types.ts";

/** Trusted in-process references; a user id alone is never an authenticated principal. */
export type SecretKeyUsePrincipal =
  | { kind: "session"; userId: string; sessionId: string; purpose?: "workspace-assistant" }
  | { kind: "client"; userId: string; trustedClientId: string; purpose?: "workspace-assistant" }
  /**
   * A person acting through an API key's session (a FluxNode run started with an `api-key` credential): the key,
   * and the session by the digest the key store keeps (never its bearer). The host's key sessions prove both again
   * at every use, so a revoked key or session, an expired session or a person no longer eligible pays nothing.
   */
  | { kind: "key-session"; userId: string; keyId: string; sessionRef: string; purpose?: "workspace-assistant" }
  | { kind: "standing"; userId: string; authorizationId: string; projectId: string; flowId: string; purpose: "loop_verification" | "repair" };

/** Rechecked at mint and consumption against current identity, tenant and IAM authority. */
export type SecretKeyUseAuthority = (input: { principal: SecretKeyUsePrincipal; key: SecretKeySummary }) => Promise<{ ownerUserId: string; expiresAtMs: number } | null>;

export type SecretKeyUseAuthorization = { id: string; principal: SecretKeyUsePrincipal; ttlMs?: number };
