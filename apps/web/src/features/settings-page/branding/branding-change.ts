import type { BrandingRow } from "./shape-branding-rows";

/** What to send to set the workspace's values: a changed field's new text, or null to clear it when it was emptied. Fields left alone are not sent. */
export function brandingChange(rows: readonly BrandingRow[], draft: Readonly<Record<string, string>>): Record<string, string | null> {
  const change: Record<string, string | null> = {};
  for (const row of rows) {
    const now = (draft[row.field.key] ?? row.workspaceValue).trim();
    if (now === row.workspaceValue) continue;
    change[row.field.key] = now === "" ? null : now;
  }
  return change;
}
