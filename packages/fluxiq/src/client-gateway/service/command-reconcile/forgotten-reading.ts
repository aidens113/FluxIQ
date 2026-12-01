import type { ClientGatewayCommandsForgotten } from "@fluxiq/contracts/client-gateway";

/**
 * A client's `client.commands_forgotten`, read all or nothing because it
 * crossed the socket: an object with a `reporting` list of command ids and
 * exactly one of a `retired` list of command ids or a `declarationSessionId`,
 * which must be `senderSessionId`, the session it came on (a client
 * acknowledges only the declaration it was sent there). Any other shape, an
 * empty or non-string id, or another session is no acknowledgement at all.
 * Fields beyond these are left out. The lists returned are fresh copies.
 */
export function readClientGatewayCommandsForgotten(input: unknown, senderSessionId: string): ClientGatewayCommandsForgotten | undefined {
  if (!isRecord(input)) return undefined;
  const reporting = idList(input.reporting);
  if (reporting === undefined) return undefined;
  const hasRetired = input.retired !== undefined;
  const hasDeclaration = input.declarationSessionId !== undefined;
  if (hasRetired === hasDeclaration) return undefined;
  if (hasRetired) {
    const retired = idList(input.retired);
    return retired === undefined ? undefined : { retired, reporting };
  }
  return input.declarationSessionId === senderSessionId ? { declarationSessionId: senderSessionId, reporting } : undefined;
}

function idList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0) return undefined;
    ids.push(item);
  }
  return ids;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
