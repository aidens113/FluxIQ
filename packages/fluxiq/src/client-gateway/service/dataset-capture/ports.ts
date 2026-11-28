import type { AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import type { ClientGatewayCommandContext } from "../command-ledger/index.ts";

export type ClientGatewayDatasetCaptureOwner = { projectId: string; runId?: string; nodeId?: string; attemptId?: string; required?: boolean };
export type ClientGatewayDatasetCaptureScope = ClientGatewayDatasetCaptureOwner & { commandId: string; sessionId: string; clientId: string };
export type ClientGatewayDatasetCaptureLease = { writer: AutomationStudioDatasetCaptureWriter; close(): Promise<void> };
/** Trusted host callbacks. They run at issuance, outside the later inbound socket context. */
export type ClientGatewayDatasetCapturePorts = {
  available?(): boolean;
  owner(input: { commandId: string; context?: ClientGatewayCommandContext }): ClientGatewayDatasetCaptureOwner | undefined;
  open(scope: ClientGatewayDatasetCaptureScope): Promise<ClientGatewayDatasetCaptureLease>;
};
