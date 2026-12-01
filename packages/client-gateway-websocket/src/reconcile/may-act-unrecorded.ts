import { ClientGatewayRecordNotKeptError } from "./record-not-kept-error.ts";

/**
 * Whether a host may still carry out a command whose `begin` threw `error`:
 * only when its record could not be kept and its act cannot make a lasting
 * change. An act that can last, or any other failure, is not carried out; the
 * host answers it as a retryable failure that did nothing, so Core may make
 * it again without doing anything twice.
 */
export function clientGatewayMayActUnrecorded(error: unknown): boolean {
  return error instanceof ClientGatewayRecordNotKeptError && !error.lasting;
}
