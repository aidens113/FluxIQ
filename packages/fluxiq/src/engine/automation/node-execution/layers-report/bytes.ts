// The size, in bytes of JSON, of what a dispatch payload reports as `clearedLayers` and as `obstruction`.

const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");

/**
 * The bytes of the payload's `clearedLayers` (each entry in turn) and of its `obstruction`, each part by itself and
 * whole: a part the attempt does not keep is stored by its size (`./read.ts`), so each is measured to its end.
 */
export function automationStudioLayersReportBytes(payload: unknown): { clearedLayers: number; obstruction: number } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { clearedLayers: 0, obstruction: 0 };
  const { clearedLayers, obstruction } = payload as { clearedLayers?: unknown; obstruction?: unknown };
  let layers = 0;
  if (Array.isArray(clearedLayers)) for (const entry of clearedLayers) layers += jsonBytes(entry) + 1;
  return { clearedLayers: layers, obstruction: obstruction === undefined ? 0 : jsonBytes(obstruction) };
}
