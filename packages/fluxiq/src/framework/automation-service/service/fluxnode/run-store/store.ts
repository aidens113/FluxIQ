// Where FluxNode run records are kept (t1114 I-2): a port, so a Core with no storage keeps them in memory
// (`./memory-store.ts`) and one with storage keeps them in each run's project (`./project-store.ts`).
//
// - `load` gives every record kept, once, as the service starts: the registry reads them back into memory and
//   from then on writes each change through `save`.
// - `save` replaces the record of its run. Saves of one run land in the order they were made.

import type { FluxNodeRunRecord } from "./record.ts";

export type FluxNodeRunStore = {
  load(): Promise<readonly FluxNodeRunRecord[]>;
  save(record: FluxNodeRunRecord): Promise<void>;
};
