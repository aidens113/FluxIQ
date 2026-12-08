"use client";

import { useState } from "react";
import { usePanelModelKeys } from "../../model-keys";
import { InlineNotice, PageLayout, PageSection, SkeletonRows } from "../../panel-kit";
import { PublishPanelPage, usePanelContext } from "../../panel-shell";
import { useSettingsData, useSettingsPort, useWorkspaceHasOthers } from "../data";
import { AiKeysSection } from "./AiKeysSection";
import { ApiKeysSection } from "../api-keys";
import { AppearanceSection } from "../appearance";
import { StartingHumannessSection } from "../humanness";
import { EngineSettingsSection } from "../engine-settings";
import { AllowanceSection } from "./AllowanceSection";
import type { EngineTool } from "../model";
import { AssistantModelSection } from "./AssistantModelSection";
import { EngineToolsSection } from "./EngineToolsSection";
import "./settings-page.css";

/** `engineTools`: the Advanced tools the deployment's panel preset lists; `mayChooseForWorkspace`: whether the signed-in role may set the workspace's default and assistant key. The route passes both from the server. */
export function SettingsPage(props: { engineTools?: readonly EngineTool[]; mayChooseForWorkspace?: boolean }) {
  const port = useSettingsPort();
  const modelKeys = usePanelModelKeys();
  const sharing = useWorkspaceHasOthers();
  const data = useSettingsData(port, { mayChooseForWorkspace: props.mayChooseForWorkspace });
  const { context } = usePanelContext();
  const [selectedId, setSelectedId] = useState("");
  const selected = data.keys.some((key) => key.id === selectedId) ? selectedId : "";
  return (
    <div className="settings-page">
      <PublishPanelPage page="settings" selection={selected ? { keyId: selected } : {}} />
      <PageLayout title="Settings" description="Your AI keys, API keys, how the assistant behaves and how FluxIQ looks.">
      {data.loadError ? <InlineNotice tone="error" message={data.loadError} /> : null}
      <AiKeysSection data={data} port={modelKeys} sharing={sharing} selectedId={selected} onSelect={setSelectedId} />
      {data.loadError ? null : data.loading ? (
        // The two sections that wait for the keys keep their room, so what is below them does not jump when they arrive.
        <div className="settings-reserve"><SkeletonRows label="Loading your settings" /></div>
      ) : (
        <>
          <AssistantModelSection data={data} />
          <AllowanceSection data={data} />
        </>
      )}
      <ApiKeysSection />
      <PageSection title="Connect a browser or app">
        <p>Connecting and approving browsers and apps is under <a href="/security/devices">API and access, Devices and apps</a>.</p>
      </PageSection>
      <StartingHumannessSection port={port} />
      <EngineSettingsSection projectId={context.projectId} />
      <AppearanceSection />
      <EngineToolsSection {...(props.engineTools ? { tools: props.engineTools } : {})} />
      </PageLayout>
    </div>
  );
}
