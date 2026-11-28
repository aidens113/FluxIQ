/** Ownership comes from the trusted writer binding, never from these source parameters. */
export type AutomationStudioDatasetCaptureBegin = {
  datasetId: string;
  sourceKey: string;
  mediaType: "application/json";
  /** Opaque schema identity interpreted by the source's domain. */
  schemaKey: string;
};
