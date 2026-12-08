import type { FluxIQProfile } from "@fluxiq/contracts/platform";
import { HandOffRefusalError, handOffEngineProfile, resolveHandOffTarget, type HandOffLookup } from "../address/index.ts";
import { sendHandOffPinned } from "./pinned.ts";
import { handOffSystemLookup } from "./system-lookup.ts";
import type { HandOffSend } from "./types.ts";

/**
 * The bytes of an endpoint's answer the handler reads. An answer is a small JSON object; this is
 * the guard on untrusted input, not a cut of anything a run captured.
 */
const HAND_OFF_REPLY_BYTE_LIMIT = 64 * 1024;

/**
 * The default hand-off transport: it checks the endpoint with `resolveHandOffTarget` (this
 * engine's own profile and the system resolver unless told otherwise) on every send, connects to
 * the IP the check approved and no other, refuses a redirect, and bounds the body. A refusal
 * rejects with `HandOffRefusalError`.
 */
export function createGuardedHandOffSend(options: { profile?: FluxIQProfile | undefined; lookup?: HandOffLookup | undefined } = {}): HandOffSend {
  const lookup = options.lookup ?? handOffSystemLookup;
  return async (url, request) => {
    const checked = await resolveHandOffTarget(url, { profile: options.profile ?? handOffEngineProfile(), lookup });
    if (!checked.ok) throw new HandOffRefusalError(checked.refusal);
    return await sendHandOffPinned(checked.target, request, HAND_OFF_REPLY_BYTE_LIMIT);
  };
}
