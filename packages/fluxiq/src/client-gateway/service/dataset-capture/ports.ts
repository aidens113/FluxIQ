import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import type { ClientGatewayCommandContext } from "../command-ledger/index.ts";

export type ClientGatewayDatasetCaptureOwner = { projectId: string; runId?: string; nodeId?: string; attemptId?: string; required?: boolean };
export type ClientGatewayDatasetCaptureScope = ClientGatewayDatasetCaptureOwner & { commandId: string; sessionId: string; clientId: string };
export type ClientGatewayDatasetCaptureLease = { writer: AutomationStudioDatasetCaptureWriter; close(): Promise<void> };
/** Trusted host callbacks. They run at issuance, outside the later inbound socket context. */
export type ClientGatewayDatasetCapturePorts = {
  available?(): boolean;
  owner(input: { commandId: string; context?: ClientGatewayCommandContext }): ClientGatewayDatasetCaptureOwner | undefined;
  open(scope: ClientGatewayDatasetCaptureScope): Promise<ClientGatewayDatasetCaptureLease>;
  /**
   * The receipt of a capture that is the host's already, for a gateway whose client is a recording: the rows its answers name
   * were streamed when the recording was made, and nothing is written through this gateway. Null where the host holds no such
   * capture. Absent, every capture an answer names must have been written under the command it answers.
   */
  recorded?(captureId: string): Promise<AutomationStudioDatasetCaptureReceipt | null>;
};
