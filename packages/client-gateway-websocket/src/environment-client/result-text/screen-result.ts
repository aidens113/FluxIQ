import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import { deepFold, type JsonValue } from "@fluxiq/contracts/core";
import { environmentTextHoldsValue, environmentValueHoldsValue, screenEnvironmentText, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";

/** The code the fixed withheld sentence carries when a client screens its own result. */
const CODE = "environment_client.text_withheld";

/**
 * A result as it may leave the client: its `message`, its `error` and every
 * string in its `data` that repeats a held value (`./held-values.ts`) is
 * replaced whole by the fixed withheld sentence, never edited in part, so
 * nothing shows the value or where it stood. A number in `data` that is a held
 * value is replaced the same way, and a key that holds one is renamed. The
 * view is left as it is: it names attributes by design, and its secret values
 * were already dropped. Anything that holds no held value is returned as it was.
 */
export function screenEnvironmentClientResult(result: ClientGatewayActionResult, held: EnvironmentHeldValues): ClientGatewayActionResult {
  const screened: ClientGatewayActionResult = { ...result };
  if (typeof result.message === "string") screened.message = screenEnvironmentText(result.message, held, CODE);
  if (typeof result.error === "string") screened.error = screenEnvironmentText(result.error, held, CODE);
  const data = result.payload?.data;
  if (data !== undefined && environmentValueHoldsValue(data, held)) screened.payload = { ...result.payload, data: screenValue(data, held) };
  return screened;
}

function screenValue(value: JsonValue, held: EnvironmentHeldValues): JsonValue {
  return deepFold<JsonValue, JsonValue>(value, (at) => {
    if (typeof at === "string") return { result: screenEnvironmentText(at, held, CODE) };
    if (typeof at === "number") return { result: Number.isFinite(at) && environmentTextHoldsValue(String(at), held) ? screenEnvironmentText(String(at), held, CODE) : at };
    if (Array.isArray(at)) return { inner: at, close: (items) => items };
    if (at === null || typeof at !== "object") return { result: at };
    let withheldKeys = 0;
    const names = Object.keys(at).map((key) => (environmentTextHoldsValue(key, held) ? `withheld_${(withheldKeys += 1)}` : key));
    return { inner: Object.values(at) as JsonValue[], close: (items) => Object.fromEntries(names.map((name, index) => [name, items[index]!])) };
  });
}
