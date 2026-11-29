/** Private ordered membership fence. Public protocol exposes only its authenticated token. */
export type DatasetCaptureInventoryFence = { position: number; captureId: string | null; digest: string };
