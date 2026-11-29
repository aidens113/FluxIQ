/** Opaque domain identity and storage timestamps; never a write grant or credential. */
export type AutomationStudioDatasetCaptureReadbackSource = {
  sourceKey: string;
  schemaKey: string;
  mediaType: "application/json";
  createdAt: number;
  updatedAt: number;
};
