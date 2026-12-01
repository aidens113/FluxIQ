import { createHash, randomBytes } from "node:crypto";
import { KeySessionError, checkSessionProofTime, readEnrolledPublicKey, readSessionProof, verifySessionProof, type KeySessionLookup, type KeySessionService } from "../model/index.ts";
import { keySessionConfiguration } from "./configuration.ts";
import { keyBindingPrincipal } from "./key-binding-principal.ts";
import { keySessionTokenDigest as tokenDigest } from "./session-token-digest.ts";
import type { KeySessionServiceOptions } from "./options.ts";

const NONCE_RETENTION_MS = 600_000;

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const SESSION_REF = /^[0-9a-f]{64}$/u;

/** Registered-key proof exchange and bearer authentication. This service does not grant resource permissions. */
export function createKeySessionService(options: KeySessionServiceOptions): KeySessionService {
  const config = keySessionConfiguration(options);
  /**
   * A stored session by its digest, proved for this deployment and its person's eligibility, then read again
   * after that check's IO, since revocation or expiry may have happened meanwhile. `touch` records the use.
   */
  const proveSession = async (hashed: string, touch: boolean, keyId?: string): Promise<KeySessionLookup> => {
    const candidate = await options.store.findSession(hashed, config.time());
    if (!candidate || candidate.session.audience !== config.audience || (keyId !== undefined && candidate.key.keyId !== keyId)) throw new KeySessionError("key.unauthorized");
    await config.requireEligible(candidate.key);
    const live = touch ? await options.store.touchSession(hashed, config.time()) : await options.store.findSession(hashed, config.time());
    if (!live || live.session.audience !== config.audience || live.key.keyId !== candidate.key.keyId || live.key.userId !== candidate.key.userId || live.key.workspaceId !== candidate.key.workspaceId) throw new KeySessionError("key.unauthorized");
    return live;
  };
  const principalOf = (live: KeySessionLookup) => ({
    principal: keyBindingPrincipal(live.key),
    keyId: live.key.keyId,
    createdAtMs: live.session.createdAtMs,
    expiresAtMs: live.session.expiresAtMs
  });
  return {
    async enrollKey(input) {
      if (typeof input !== "object" || input === null || Object.keys(input).some((field) => !["userId", "workspaceId", "publicKey"].includes(field))) {
        throw new KeySessionError("key.bad_enrollment");
      }
      keyBindingPrincipal(input);
      let parsed: ReturnType<typeof readEnrolledPublicKey>;
      try {
        parsed = readEnrolledPublicKey(input.publicKey);
      } catch {
        throw new KeySessionError("key.bad_enrollment");
      }
      await config.requireEligible(input);
      const record = await options.store.enroll({
        keyId: parsed.keyId,
        publicKey: parsed.publicKey,
        userId: input.userId,
        workspaceId: input.workspaceId,
        createdAtMs: config.time(),
        revokedAtMs: null,
        lastUsedAtMs: null
      });
      if (!record) throw new KeySessionError("key.bad_enrollment");
      return record;
    },
    async listKeys(binding) {
      keyBindingPrincipal(binding);
      await config.requireEligible(binding);
      return options.store.listKeys(binding);
    },
    async exchange(input) {
      const proof = readSessionProof(input);
      if (proof.aud !== config.audience) throw new KeySessionError("key.bad_audience");
      checkSessionProofTime(proof.time, config.time());
      const key = await options.store.getKey(proof.keyId);
      if (!key || key.revokedAtMs !== null) throw new KeySessionError("key.unknown");
      verifySessionProof(proof, key);
      await config.requireEligible(key);
      const nowMs = config.time();
      checkSessionProofTime(proof.time, nowMs);
      const sessionToken = `fxs1.${randomBytes(32).toString("base64url")}`;
      const expiresAt = nowMs + config.lifetimeMs;
      const result = await options.store.issue({
        keyId: key.keyId,
        nonceDigest: digest(proof.nonce),
        nonceExpiresAtMs: nowMs + NONCE_RETENTION_MS,
        session: {
          tokenDigest: digest(sessionToken),
          keyId: key.keyId,
          audience: config.audience,
          createdAtMs: nowMs,
          expiresAtMs: expiresAt,
          revokedAtMs: null,
          lastUsedAtMs: null
        }
      });
      if (result === "replayed") throw new KeySessionError("key.replayed");
      if (result !== "issued") throw new KeySessionError("key.unknown");
      return { sessionToken, expiresAt, serverTime: nowMs };
    },
    authenticate: async (token) => principalOf(await proveSession(tokenDigest(token), true)),
    async validateSession(reference) {
      const keyId: unknown = reference?.keyId;
      const sessionRef: unknown = reference?.sessionRef;
      if (typeof keyId !== "string" || !keyId || typeof sessionRef !== "string" || !SESSION_REF.test(sessionRef)) throw new KeySessionError("key.unauthorized");
      return principalOf(await proveSession(sessionRef, false, keyId));
    },
    revokeKey: (keyId) => options.store.revokeKey(keyId, config.time()),
    revokeSession: (token) => options.store.revokeSession(tokenDigest(token), config.time())
  };
}
