import type { KeySessionReference } from "../model/index.ts";
import { keySessionTokenDigest } from "./session-token-digest.ts";

/**
 * The actor session a person acting through an API key's session is known by (`key-session:<keyId>:<digest>`):
 * the payer a FluxNode run's model calls carry, which Secret Keys reads back as a `key-session` principal and
 * proves again through the host's key sessions at each use. It names the session by the digest the key store
 * keeps, never by its bearer, so a run record or log holding it holds nothing that authenticates.
 */
const PREFIX = "key-session:";
const KEY_ID = /^fxk_[A-Za-z0-9_-]{26}$/u;
const SESSION_REF = /^[0-9a-f]{64}$/u;

/** The actor session for a key session `authenticate` just accepted: its key and its bearer, which is digested here. */
export function keySessionActorId(input: { keyId: string; token: string }): string {
  if (!KEY_ID.test(input.keyId)) throw new TypeError("A key session actor needs the key's id.");
  return `${PREFIX}${input.keyId}:${keySessionTokenDigest(input.token)}`;
}

/**
 * The key session an actor session names, or null when it names none (a panel session, a paired client).
 * One that claims to be a key session and is malformed throws: it is never taken for another kind.
 */
export function readKeySessionActorId(actorSessionId: string): KeySessionReference | null {
  if (!actorSessionId.startsWith(PREFIX)) return null;
  const [keyId, sessionRef, ...rest] = actorSessionId.slice(PREFIX.length).split(":");
  if (rest.length || !keyId || !sessionRef || !KEY_ID.test(keyId) || !SESSION_REF.test(sessionRef)) throw new TypeError("The key session actor is malformed.");
  return { keyId, sessionRef };
}
