import { automationStudioDomainBuildStateSegment as segment } from "./segment.ts";
import type { AutomationStudioDomainBuildStatePlace as Place } from "./storage/index.ts";
import type { AutomationStudioDomainBuildStateScope } from "./types.ts";

// Where each record lives under a Flow's `domain-build-state` directory (t1124):
//
//   flow/<domain>/<key>                     a value of the Flow's own scope
//   builds/<build>/build                    a build's marker (`./record.ts`)
//   builds/<build>/values/<domain>/<key>    a value of that build
//
// One record per value, so writing one key writes that record alone. A build's
// values for every domain sit under its one directory, so a build that ends
// goes with one removal, and the Flow's builds are found by their markers.

type Flow = { projectId: string; flowId: string };
type Build = Flow & { buildId: string };

export const automationStudioDomainBuildStateLayout = Object.freeze({
  /** The record of `key` for `domainId` in `scope`: the build's when it names one, else the Flow's own. */
  value(domainId: string, scope: AutomationStudioDomainBuildStateScope, key: string): Place {
    const below = [segment(domainId), segment(key)];
    return { projectId: scope.projectId, flowId: scope.flowId, path: scope.buildId === undefined ? ["flow", ...below] : ["builds", segment(scope.buildId), "values", ...below] };
  },

  /** The directory every build of the Flow is under. */
  builds(flow: Flow): Place {
    return { projectId: flow.projectId, flowId: flow.flowId, path: ["builds"] };
  },

  /** The directory of one build: its marker and every domain's values. */
  build(build: Build): Place {
    return { projectId: build.projectId, flowId: build.flowId, path: ["builds", segment(build.buildId)] };
  },

  /** The name of a build's marker within its directory. */
  marker: "build",

  /** The schema-1 document a domain kept for a whole Flow before t1124, `<flow>/domain-build-state/<folded domain>.json`. */
  legacy(flow: Flow, foldedDomain: string): Place {
    return { projectId: flow.projectId, flowId: flow.flowId, path: [foldedDomain] };
  }
});
