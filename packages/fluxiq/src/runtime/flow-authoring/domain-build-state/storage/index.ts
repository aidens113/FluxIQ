// Barrel for where a domain's build state records live: program-state
// documents in files, rows of a storage root's SQLite layout over the store's
// own connections, or memory without a root (t1124).
export { AutomationStudioDomainBuildStateFiles } from "./files.ts";
export { AutomationStudioDomainBuildStateMemory } from "./memory.ts";
export { AutomationStudioDomainBuildStateRows, type AutomationStudioDomainBuildStateRowsLayout } from "./rows.ts";
export type { AutomationStudioDomainBuildStatePlace, AutomationStudioDomainBuildStateStorage } from "./types.ts";
