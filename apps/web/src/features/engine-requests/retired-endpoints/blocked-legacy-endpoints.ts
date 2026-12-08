/** Automation Studio endpoints the browser may no longer call: each was retired for a bounded v2 list, detail or mutation API. */
export const AUTOMATION_STUDIO_BROWSER_BLOCKED_LEGACY_ENDPOINTS = Object.freeze([
  "snapshot",
  "list-project-artifacts",
  "list-flows",
  "get-flow",
  "get-flow-router",
  "save-flow",
  "save-project-hierarchy",
  "repair-recording-state-index"
] as const);
