/**
 * `begin` could not keep what a client must keep before a command is carried
 * out: the mark that it was received, or its in-flight record. `lasting` says
 * whether the command's act can make a lasting change, by the domain's own
 * rule. A host carries out a lasting act only once `begin` resolved; this
 * error means it must not, and answers the command as a retryable failure
 * that did nothing (`clientGatewayMayActUnrecorded`). The cause is the
 * storage failure.
 */
export class ClientGatewayRecordNotKeptError extends Error {
  readonly code = "client_gateway.record_not_kept";

  constructor(readonly commandId: string, readonly lasting: boolean, cause: unknown) {
    super(`The record of an action in flight could not be kept: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "ClientGatewayRecordNotKeptError";
  }
}
