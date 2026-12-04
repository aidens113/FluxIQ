import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import { environmentTextScreen, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";

/**
 * A result as it may leave the client: where its own words (`message`, `error`)
 * repeat a held secret (`./held-values.ts`), that span alone is replaced. What
 * the act captured (`data`) and the view are never read here: their secret
 * attributes were dropped where they stood, and everything else is sent as it
 * was captured, whatever it repeats.
 */
export function screenEnvironmentClientResult(result: ClientGatewayActionResult, held: EnvironmentHeldValues): ClientGatewayActionResult {
  const screen = environmentTextScreen(held, [result.message, result.error]);
  return {
    ...result,
    ...(typeof result.message === "string" ? { message: screen.screened(result.message) } : {}),
    ...(typeof result.error === "string" ? { error: screen.screened(result.error) } : {})
  };
}
