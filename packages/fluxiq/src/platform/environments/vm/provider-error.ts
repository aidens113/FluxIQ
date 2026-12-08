/**
 * How a provider call failed, in words no provider owns:
 * - `throttled`: the provider asked for fewer requests; the same call may be repeated after a wait;
 * - `transient`: the provider failed on its side, or the answer was lost; the same call may be repeated;
 * - `not-found`: the provider does not know the machine, or does not show it yet;
 * - `incorrect-state`: the machine is not in a state the call applies to;
 * - `token-conflict`: the client token was used for a different request;
 * - `refused`: anything else; repeating the call will not change the answer.
 */
export type VmProviderErrorCode = "throttled" | "transient" | "not-found" | "incorrect-state" | "token-conflict" | "refused";

/** A failed provider call, with the provider's own code kept for the message. */
export class VmProviderError extends Error {
  readonly code: VmProviderErrorCode;
  readonly providerCode: string;

  constructor(code: VmProviderErrorCode, providerCode: string, message: string) {
    super(message);
    this.name = "VmProviderError";
    this.code = code;
    this.providerCode = providerCode;
  }
}
