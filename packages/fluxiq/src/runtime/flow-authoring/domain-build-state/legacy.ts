import type { JsonValue } from "../../../core/index.ts";
import { safeSegment } from "../../../framework/persistence/program-state/storage.ts";
import { AUTOMATION_STUDIO_DOMAIN_BUILD_STATE_FORMATS as FORMATS } from "./formats.ts";
import { automationStudioDomainBuildStateLayout as layout } from "./layout.ts";
import { automationStudioDomainBuildStateRecords as records } from "./record.ts";
import { AutomationStudioDomainBuildStateRefusal as Refusal } from "./refusal.ts";
import type { AutomationStudioDomainBuildStateStorage } from "./storage/index.ts";

// Before t1124 a domain's values for one Flow were one schema-1 document,
// `<flow>/domain-build-state/<folded domain>.json`, every scope in it. Its
// Flow-scoped values -- the ways out a person cleared -- outlive every build,
// so they are carried into a record each, except where a record already holds
// that key, which is newer. Its build scopes are not: they were written by a
// host that has since stopped, and Core never resumes a build an earlier host
// was running (`../../project-agents/supervisor/state.ts`, t683), so they are
// state no build can still read. The document is then removed.
//
// A document of another shape is refused, never read as empty, as it always
// was. One that another domain's id folds to is that domain's, and is left for
// it to carry.

/** Carries `domainId`'s schema-1 document for `flow`, if there is one, into records (header). */
export async function migrateAutomationStudioDomainBuildStateLegacy(storage: AutomationStudioDomainBuildStateStorage, domainId: string, flow: { projectId: string; flowId: string }): Promise<void> {
  const place = layout.legacy(flow, safeSegment(domainId));
  const stored = await storage.read(place);
  if (stored === undefined) return;
  if (stored.schemaVersion !== 1 || !isRecord(stored.builds)) throw new Refusal("domain_build_state.document_invalid", "document");
  if (stored.domainId !== domainId) return;
  if (stored.flow !== undefined) {
    if (!isRecord(stored.flow) || !isRecord(stored.flow.values)) throw new Refusal("domain_build_state.document_invalid", "document.flow");
    for (const [key, value] of Object.entries(stored.flow.values)) {
      if (!FORMATS.key.test(key)) throw new Refusal("domain_build_state.document_invalid", "document.flow.values");
      const at = layout.value(domainId, flow, key);
      if ((await storage.read(at)) === undefined) await storage.write(at, records.value({ domainId, buildId: null, key }, value));
    }
  }
  await storage.remove(place);
}

function isRecord(value: JsonValue | undefined): value is Record<string, JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
