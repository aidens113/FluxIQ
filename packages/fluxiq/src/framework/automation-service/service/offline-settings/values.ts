/**
 * What one layer says of the two settings (t1114, I-7): `recordings` (every exploring or repairing
 * attempt's recording is saved with its Flow) and `offlineEngine` (the Flow is run offline against
 * those recordings). A setting a layer leaves out, or leaves undefined, is decided by the layers below it.
 */
export type AutomationStudioOfflineSettingValues = {
  readonly recordings?: boolean | undefined;
  readonly offlineEngine?: boolean | undefined;
};
