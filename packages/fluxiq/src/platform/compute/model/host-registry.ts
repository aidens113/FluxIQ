import type { ComputeEnrolmentToken, ComputeHost, ComputeHostActivity, ComputeHostCredential } from "./types.ts";

/** What an enrolment answers: the new host, or one refusal that names nothing about the token. */
export type ComputeEnrolResult = { ok: true; host: ComputeHost } | { ok: false; reason: "token-invalid" };

/**
 * Durable hosts, tokens and credentials (the compute store implements it; tests use a fake). Each method
 * is atomic across connections and processes. `channel` and `credentials` use only this port.
 */
export interface ComputeHostRegistry {
  createToken(token: ComputeEnrolmentToken): Promise<void>;
  listTokens(filter: { poolId?: string; workspaceId?: string | null }): Promise<ComputeEnrolmentToken[]>;
  revokeToken(tokenId: string, atMs: number): Promise<boolean>;
  /**
   * In one transaction: finds the token by digest, refuses it unless unrevoked, unexpired at `nowMs`
   * and with a use left, spends one use and records the host under the token's pool.
   */
  enrolHost(input: { tokenDigest: string; nowMs: number; host: Omit<ComputeHost, "poolId" | "tokenId"> }): Promise<ComputeEnrolResult>;
  getHost(hostId: string): Promise<ComputeHost | null>;
  listHosts(filter?: { poolId?: string }): Promise<ComputeHost[]>;
  /** Writes the given fields; null when the host is gone. Never un-revokes. */
  updateHost(hostId: string, change: Partial<Omit<ComputeHost, "hostId" | "publicKey" | "installId" | "revokedAtMs">>): Promise<ComputeHost | null>;
  /** Marks the host revoked and every credential of it revoked, in one transaction; false if already revoked or gone. */
  revokeHost(hostId: string, atMs: number): Promise<boolean>;
  /** Records a nonce as used until `expiresAtMs`; false when it was already used (a replay). */
  consumeNonce(nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean>;
  /**
   * In one transaction: stores `credential` and sets the host's counter to `credential.counter`, only if
   * the host is unrevoked and its counter is still `expectedCounter`. False when another renewal moved
   * the counter first (a copied key, M6), so no two renewals from one counter both succeed.
   */
  advanceCredential(input: { expectedCounter: number; credential: ComputeHostCredential }): Promise<boolean>;
  findCredential(digest: string): Promise<ComputeHostCredential | null>;
  recordActivity(entry: ComputeHostActivity): Promise<void>;
  listActivity(hostId: string, page: { beforeMs?: number; limit: number }): Promise<ComputeHostActivity[]>;
}
