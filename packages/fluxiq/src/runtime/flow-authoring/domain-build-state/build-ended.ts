import type { AutomationStudioDomainBuildStateBuild } from "./types.ts";

/**
 * What a bound domain may declare to hear that a build ended (t1125): on the
 * evidence binding it binds (`bindLlmEvidenceRuntime`), beside its tools.
 *
 * Core calls `buildEnded` once per build, after `endBuild` has removed (or
 * failed to remove) the build's values from the store, however the build
 * ended: finished, failed or thrown (`./build-lifetime.ts`). The domain lets go of whatever it held in
 * its own process for that build, and reads the store again the next time it
 * needs anything, so no domain needs a count of builds to bound its memory.
 * The build is the domain's own frozen copy. A domain without it works as
 * before. A throw fails the build's call, as a store failure would, so a
 * domain keeps it to forgetting.
 */
export type AutomationStudioDomainBuildEndedPort = {
  buildEnded?(build: AutomationStudioDomainBuildStateBuild): void | Promise<void>;
};
