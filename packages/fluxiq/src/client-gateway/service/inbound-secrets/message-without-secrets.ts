import type { ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import { environmentHeldValues, environmentSecretValues, environmentTextScreen, withoutEnvironmentSecretValues, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";

/**
 * A client's message as it passes the gateway's door, whatever client sent it:
 * every value an environment node in it marks secret is dropped
 * (`withoutEnvironmentSecretValues`), and first the client's own words that
 * repeat one of those values have that span replaced (`environmentTextScreen`),
 * so a secret a client repeats in its own words does not get past the door
 * either. The words are a result's `message`, `error` and failure `code`,
 * `expected` and `actual`, in an action result and in the result a reconcile
 * answer carries, and an error's `message` and `code`. What the client captured
 * is data, and is never searched. A message with no secret value comes back as
 * itself.
 */
export function clientGatewayMessageWithoutSecrets(message: ClientGatewayClientMessage): ClientGatewayClientMessage {
  const dropped = withoutEnvironmentSecretValues(message);
  if (dropped === message) return message;
  const held = environmentHeldValues(environmentSecretValues(message));
  if (held.byFirstKey.size === 0) return dropped;
  if (dropped.type === "client.action_result") return { ...dropped, payload: screenedResult(dropped.payload, held) };
  if (dropped.type === "client.reconcile_result" && isRecord(dropped.payload) && isRecord(dropped.payload.result)) return { ...dropped, payload: { ...dropped.payload, result: screenedResult(dropped.payload.result, held) } };
  if (dropped.type === "client.error") return { ...dropped, payload: screenedWords(dropped.payload, ["message", "code"], held) };
  return dropped;
}

/** A result with its words screened, and every other field as it came. */
function screenedResult<Result>(result: Result, held: EnvironmentHeldValues): Result {
  if (!isRecord(result)) return result;
  const words = screenedWords(result, ["message", "error"], held);
  return (isRecord(result.failure) ? { ...words, failure: screenedWords(result.failure, ["code", "expected", "actual"], held) } : words) as Result;
}

/** `record` with each of its `fields` that is text screened, in one screen read over all of them. */
function screenedWords<Record_ extends object>(record: Record_, fields: readonly string[], held: EnvironmentHeldValues): Record_ {
  if (!isRecord(record)) return record;
  const texts = fields.map((field) => record[field]).filter((text): text is string => typeof text === "string");
  if (texts.length === 0) return record;
  const screen = environmentTextScreen(held, texts);
  const out: Record<string, unknown> = { ...record };
  for (const field of fields) {
    const text = record[field];
    if (typeof text === "string") out[field] = screen.screened(text);
  }
  return out as Record_;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
