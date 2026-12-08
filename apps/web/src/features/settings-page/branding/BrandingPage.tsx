"use client";

import { useMemo } from "react";
import { PageLayout, ResourceView, useResource } from "../../panel-kit";
import { createPanelEngineSettingsApi, type EngineSettingsApi } from "../engine-settings";
import { BrandingForm } from "./BrandingForm";

/** Settings, Branding: the panel's product name, logo, accent colour and screens, as they stand and where each came from, and the workspace's own values. */
export function BrandingPage(props: { api?: EngineSettingsApi }) {
  const api = useMemo(() => props.api ?? createPanelEngineSettingsApi(), [props.api]);
  const settings = useResource(async () => {
    const read = await api.read();
    if (!read.ok) throw new Error(read.error);
    return read.settings;
  });
  return (
    <PageLayout title="Branding" description="The product name, logo and accent colour people see, and which screens the panel shows." back={{ href: "/settings", label: "Settings" }}>
      <ResourceView resource={settings} loadingLabel="Loading branding" errorTitle="Could not read the branding" errorMessage="Check that the engine is running, then try again.">
        {(read) => <BrandingForm api={api} settings={read} />}
      </ResourceView>
    </PageLayout>
  );
}
