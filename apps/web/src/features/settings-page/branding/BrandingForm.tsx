"use client";

import { useState } from "react";
import { Button, InlineNotice, PageSection } from "../../panel-kit";
import type { EngineSettingsApi, EngineSettingsRead } from "../engine-settings";
import { BrandingFieldControl } from "./BrandingFieldControl";
import { brandingChange } from "./branding-change";
import { shapeBrandingRows } from "./shape-branding-rows";

type Outcome = { tone: "success" | "error"; message: string } | undefined;

/** The workspace's branding values, with where each value in use comes from, and Save. A refused value is said back in the server's plain words. */
export function BrandingForm(props: { settings: EngineSettingsRead; api: EngineSettingsApi }) {
  const [settings, setSettings] = useState(props.settings);
  const rows = shapeBrandingRows(settings.items);
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((row) => [row.field.key, row.workspaceValue])));
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();

  if (!settings.canReadAccess || rows.length === 0) {
    return <InlineNotice tone="warning" title="Only an administrator can see or change branding" message="Ask an administrator of this workspace to open this page." />;
  }

  const save = async (): Promise<void> => {
    const change = brandingChange(rows, draft);
    if (Object.keys(change).length === 0) {
      setOutcome({ tone: "success", message: "Nothing has changed." });
      return;
    }
    setBusy(true);
    setOutcome(undefined);
    const result = await props.api.write({ scope: "workspace" }, change);
    setBusy(false);
    if (!result.ok) {
      setOutcome({ tone: "error", message: result.error });
      return;
    }
    setSettings(result.settings);
    setDraft(Object.fromEntries(shapeBrandingRows(result.settings.items).map((row) => [row.field.key, row.workspaceValue])));
    setOutcome({ tone: "success", message: "Saved. Reload the page to see the new branding everywhere." });
  };

  return (
    <PageSection title="This workspace" description="What you set here applies to this workspace's panel. The settings file sets the starting values, and what you set here wins over it. Leave a field empty to go back to the starting value.">
      <form onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}>
        {rows.map((row) => (
          <BrandingFieldControl key={row.field.key} onChange={(value) => setDraft((before) => ({ ...before, [row.field.key]: value }))} row={row} value={draft[row.field.key] ?? ""} />
        ))}
        {outcome ? <InlineNotice message={outcome.message} tone={outcome.tone} /> : null}
        <Button busy={busy} type="submit" variant="primary">Save branding</Button>
      </form>
    </PageSection>
  );
}
