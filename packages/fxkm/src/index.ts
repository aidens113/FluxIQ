/** Public entry for `@fluxiq/fxkm` — Rust zero-copy mmap symbolic model database engine. */

import { loadNativeFxkm } from "./native.ts";
import type {
  FxkmBuildOptions,
  FxkmOpenOptions,
  NativeFxkmBuilder,
  NativeFxkmStore
} from "./types.ts";

export type * from "./types.ts";
export { loadNativeFxkm } from "./native.ts";

/** Creates a streaming bounded-RAM `.fxkm` builder backed by Rust. */
export function createFxkmBuilder(options?: FxkmBuildOptions): NativeFxkmBuilder {
  const binding = loadNativeFxkm();
  return new binding.FxkmBuilderHandle(options);
}

/** Opens a multi-layer `.fxkm` + L2.5 WAL store backed by zero-copy `mmap`. */
export function openFxkmLayeredStore(options: FxkmOpenOptions): NativeFxkmStore {
  const binding = loadNativeFxkm();
  return binding.FxkmStoreHandle.open(options);
}
