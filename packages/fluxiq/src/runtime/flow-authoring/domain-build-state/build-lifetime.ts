import type { AutomationStudioDomainBuildStateStore } from "./store.ts";
import type { AutomationStudioDomainBuildStateBuild } from "./types.ts";

/**
 * Runs `body` as one build of a Flow (t1124, t1125): the store marks the build
 * running (`startBuild`), and once `body` has returned or thrown, the store
 * removes the build's values (`endBuild`) and then the bound domain hears that
 * the build ended (`buildEnded`, `./build-ended.ts`), even when the store
 * failed to remove them. What `body` answered, or threw, is what the caller
 * gets, unless the store or the domain's hook fails after it: that failure is
 * thrown in its place, never hidden.
 *
 * `domain` is the bundle the engine already holds for the build's domain (its
 * evidence binding); the hook is read off it when the build starts, so the
 * domain that served the build is the one told it ended. A domain that
 * declares none, or no domain, is simply not told.
 */
export async function runAutomationStudioDomainBuild<Answer>(
  input: {
    store: Pick<AutomationStudioDomainBuildStateStore, "startBuild" | "endBuild">;
    domain: object | undefined;
    build: AutomationStudioDomainBuildStateBuild;
  },
  body: () => Promise<Answer>
): Promise<Answer> {
  const build = { projectId: input.build.projectId, flowId: input.build.flowId, buildId: input.build.buildId };
  const ended = buildEndedHook(input.domain);
  await input.store.startBuild(build);
  try {
    return await body();
  } finally {
    try {
      await input.store.endBuild(build);
    } finally {
      await ended?.(Object.freeze({ ...build }));
    }
  }
}

/** The domain's `buildEnded`, bound to the domain, or none when it declares no function by that name. */
function buildEndedHook(domain: object | undefined): ((build: AutomationStudioDomainBuildStateBuild) => Promise<void>) | undefined {
  if (domain === undefined || !("buildEnded" in domain)) return undefined;
  const hook = domain.buildEnded;
  if (typeof hook !== "function") return undefined;
  return async (build) => { await hook.call(domain, build); };
}
