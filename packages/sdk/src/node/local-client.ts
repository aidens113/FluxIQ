// Loads `fluxiq/local` dynamically so `@fluxiq/sdk` keeps zero build/package dependency on `fluxiq`.

import { SdkError } from "../errors/index.ts";
import type { LocalFluxIQ, LocalFluxIQOptions } from "./local-types.ts";

const LOCAL_MODULE_SPECIFIER = "fluxiq/local";

export type LocalModuleExports = {
  createLocalFluxIQ?: (options?: LocalFluxIQOptions) => Promise<LocalFluxIQ>;
};

export type LocalModuleLoader = () => Promise<LocalModuleExports>;

const defaultLoader: LocalModuleLoader = async () => {
  const modName = LOCAL_MODULE_SPECIFIER;
  return (await import(/* @vite-ignore */ modName)) as LocalModuleExports;
};

/** Opens an embedded local FluxIQ instance by dynamically loading `fluxiq/local`. */
export async function createLocalConnection(
  options?: LocalFluxIQOptions,
  loadModule: LocalModuleLoader = defaultLoader
): Promise<LocalFluxIQ> {
  let mod: LocalModuleExports;
  try {
    mod = await loadModule();
  } catch (error) {
    if (isMissingFluxiqModule(error)) {
      throw new SdkError("connection", 'FluxIQ.local() requires the "fluxiq" package to be installed.', {
        hint: "Install `fluxiq` beside `@fluxiq/sdk`, or use `FluxIQ.connect()` to reach a running server.",
        cause: error
      });
    }
    throw error;
  }
  if (typeof mod.createLocalFluxIQ !== "function") {
    throw new SdkError("connection", 'The installed "fluxiq/local" module does not export createLocalFluxIQ().');
  }
  return await mod.createLocalFluxIQ(options);
}

function isMissingFluxiqModule(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/Cannot find (?:package|module) ['"]fluxiq(?:\/local)?['"]/u.test(error.message)) return true;
  const code = (error as Error & { code?: unknown }).code;
  return code === "ERR_PACKAGE_PATH_NOT_EXPORTED" && error.message.includes("fluxiq");
}
