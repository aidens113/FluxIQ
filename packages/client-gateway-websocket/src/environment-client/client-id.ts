import { EnvironmentClientError } from "./error.ts";

/**
 * Checks the id a client names itself by, with the rules the gateway holds a
 * client id to: a non-empty string of at most 128 characters, no space at
 * either end and no control characters. The value is never shown in the error,
 * since a caller may have passed something it did not mean to.
 */
export function environmentClientId(value: unknown): string {
  if (typeof value === "string" && value.length > 0 && value.length <= 128 && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value)) return value;
  throw new EnvironmentClientError(
    "environment_client.client_id_required",
    "clientId must be a stable name for this installation, kept the same across restarts, so the server keeps recognising it instead of asking a person to approve it again. Give a text of 1 to 128 characters with no space at either end and no control characters."
  );
}
