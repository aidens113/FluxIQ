/** Server-issued names and transient transport allowance for one authorized command. */
export type ClientGatewayDatasetCaptureGrant = {
  version: 1;
  datasetId: string;
  sourceKey: string;
  chunkBytes: number;
  required: boolean;
};
