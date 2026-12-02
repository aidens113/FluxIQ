import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { AutomationStudioDomainBuildStateRefusal as Refusal } from "./refusal.ts";

// What is stored (schema version 2, t1124): one record per value -- a domain's
// key in one build, or in the Flow's own scope -- and one marker per build that
// has written anything, which is how the store finds a Flow's builds again
// (`./store.ts`). Each record names itself in full, because its place is only
// a segment of each name (`./segment.ts`): a record whose names are not the
// ones asked for is refused, never read as another's value or as none.
//
// Values are kept as the JSON they were put as. Core never reads into them.

/** Where a value belongs: its domain, its key, and its build (`null` for the Flow's own scope). */
type ValueName = { domainId: string; buildId: string | null; key: string };

export const automationStudioDomainBuildStateRecords = Object.freeze({
  /** The record that stores `value` under `name`. */
  value(name: ValueName, value: JsonValue): JsonObject {
    return { schemaVersion: 2, kind: "value", domainId: name.domainId, buildId: name.buildId, key: name.key, value };
  },

  /** The value a stored record holds for `name`; undefined when nothing is stored there. */
  valueOf(stored: JsonObject | undefined, name: ValueName): JsonValue | undefined {
    if (stored === undefined) return undefined;
    if (stored.schemaVersion !== 2 || stored.kind !== "value" || !Object.prototype.hasOwnProperty.call(stored, "value")) throw new Refusal("domain_build_state.document_invalid", "record");
    if (stored.domainId !== name.domainId) throw new Refusal("domain_build_state.domain_mismatch", "record.domainId");
    if (stored.buildId !== name.buildId || stored.key !== name.key) throw new Refusal("domain_build_state.document_invalid", "record");
    return stored.value;
  },

  /** The marker of a build of the Flow `projectId`/`flowId`, written before its first value. */
  build(scope: { projectId: string; flowId: string; buildId: string }): JsonObject {
    return { schemaVersion: 2, kind: "build", projectId: scope.projectId, flowId: scope.flowId, buildId: scope.buildId };
  },

  /** The build a stored marker names, or undefined for a record that is not a marker. */
  buildOf(stored: JsonObject): string | undefined {
    return stored.schemaVersion === 2 && stored.kind === "build" && typeof stored.buildId === "string" ? stored.buildId : undefined;
  }
});
