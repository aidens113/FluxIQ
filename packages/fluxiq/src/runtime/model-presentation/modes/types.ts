import type { AutomationStudioRecordJsonPosition } from "@fluxiq/contracts/records";
import type { ModelPresentationTick } from "../pace.ts";
import type { ModelPresentationSizes } from "../sizes.ts";
import type { ModelPresentationCoverage } from "../types.ts";

/** A point inside one value's canonical JSON: the walker position before a fragment, and the code units of it already shown. */
export type ModelPresentationSlicePosition = { walk: AutomationStudioRecordJsonPosition; skip: number };

/** Where a mode's next page starts. Held only in the presenter's cursor records. */
export type ModelPresentationPosition =
  | { mode: "json"; slice: ModelPresentationSlicePosition }
  | { mode: "records"; index: number; inner: { slice: ModelPresentationSlicePosition | undefined; startIndex: number; total: number } | undefined }
  | { mode: "structure"; ordinal: number };

export type ModelPresentationPageInput = {
  /** The frozen value at the pointer. */
  value: unknown;
  position: ModelPresentationPosition | undefined;
  /** UTF-8 bytes the payload may add to its empty form (`""` or `[]`). */
  room: number;
  startIndex: number;
  total: number;
  tick: ModelPresentationTick;
  sizes: ModelPresentationSizes;
};

export type ModelPresentationPage =
  | { kind: "page"; payload: string; coverage: ModelPresentationCoverage; complete: boolean; next: ModelPresentationPosition | undefined }
  /** Not even one unit of progress fits; `minimumBytes` is what the payload would need beyond its empty form. */
  | { kind: "overflow"; minimumBytes: number };
