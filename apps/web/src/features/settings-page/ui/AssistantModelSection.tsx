"use client";

import { useState, type FormEvent } from "react";
import { Button, PageSection } from "../../panel-kit";
import type { SettingsData } from "../data";
import { assistantChoice, resolveProviderCatalogId, workspaceKeyStatus } from "../model";
import { ModelRoutingControls } from "./ModelRoutingControls";

/** "The assistant uses [key] [model]" plus inline MeritRouter routing policy, role assignments, and endpoint health. */
export function AssistantModelSection(props: { data: SettingsData }) {
  const { data } = props;
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [customModel, setCustomModel] = useState("");
  const choice = assistantChoice(data.keys, data.choices, data.routerStatus?.discoveredModels);
  const keyStatus = workspaceKeyStatus(data.keys, data.choices);
  const readOnlyRouting = data.choices.mayChoose === false;
  const effectiveProviderId = resolveProviderCatalogId(choice.effectiveKey?.provider);
  async function save(pick: { keyId: string; model: string }) {
    setBusy(true);
    const failure = await data.saveAssistant(pick);
    setBusy(false);
    setStatus(failure || (pick.model ? `Saved (${pick.model}).` : "Saved."));
  }
  async function refreshModels() {
    if (!data.discoverModels || !effectiveProviderId || !choice.effectiveKey) return;
    setBusy(true);
    setStatus("Refreshing models…");
    const result = await data.discoverModels(effectiveProviderId, choice.effectiveKey.id);
    setBusy(false);
    setStatus(result.detail);
  }
  function saveCustomModel(event: FormEvent) {
    event.preventDefault();
    const trimmed = customModel.trim();
    if (!trimmed) return;
    void save({ keyId: choice.keyId, model: trimmed }).then(() => setCustomModel(""));
  }
  return (
    <div id="assistant-model">
      <PageSection title="The assistant">
        {choice.workspace && keyStatus === "not-chosen" ? (
          <p className="settings-assistant-row">No key pays for your messages to the assistant yet. An owner or administrator of this workspace chooses one in Settings, from a key its holder has offered to the workspace.</p>
        ) : choice.workspace && keyStatus === "not-offered" ? (
          <p className="settings-assistant-row">The key chosen for this workspace has not been offered to it by the person who added it, so it does not pay for your messages yet. They can offer it in Settings, or an owner or administrator of this workspace can choose another.</p>
        ) : choice.workspace ? (
          <p className="settings-assistant-row">
            The assistant uses this workspace&rsquo;s {choice.workspace.provider || "AI"} key, with {choice.workspace.model || <>the provider&rsquo;s usual model</>}. An owner or administrator of this workspace chooses them.
          </p>
        ) : choice.keys.length === 0 ? <p>Add an AI key above to turn the assistant on.</p> : (
          <>
            <div className="settings-assistant-row">
              <span>The assistant uses</span>
              <label className="field"><span className="field-label">Key</span>
                <select value={choice.keyId} disabled={busy} onChange={(event) => void save({ keyId: event.target.value, model: "" })}>
                  <option value="">The default key{choice.effectiveKey && !choice.keyId ? ` (${choice.effectiveKey.name})` : ""}</option>
                  {choice.keys.map((key) => <option key={key.id} value={key.id}>{key.name}</option>)}
                </select>
              </label>
              <label className="field"><span className="field-label">Model</span>
                <select value={choice.model} disabled={busy || choice.models.length === 0} onChange={(event) => void save({ keyId: choice.keyId, model: event.target.value })}>
                  <option value="">The provider&rsquo;s usual model</option>
                  {choice.models.map((model) => <option key={model} value={model}>{model}</option>)}
                </select>
              </label>
              {data.discoverModels && effectiveProviderId && choice.effectiveKey ? (
                <Button disabled={busy} onClick={() => void refreshModels()}>Refresh models</Button>
              ) : null}
            </div>
            <details className="settings-custom-model">
              <summary>Use a custom model ID</summary>
              <form className="settings-assistant-row" onSubmit={saveCustomModel}>
                <label className="field">
                  <span className="field-label">Model ID</span>
                  <input
                    type="text"
                    value={customModel}
                    disabled={busy}
                    placeholder="e.g. gemini-3-flash-preview"
                    onChange={(event) => setCustomModel(event.target.value)}
                  />
                </label>
                <Button type="submit" disabled={busy || !customModel.trim()}>Use model</Button>
              </form>
            </details>
          </>
        )}
        <p>The key says who you pay and whose account the assistant uses. The model is the AI that answers; the usual model is a good choice unless you want a cheaper or a stronger one. Your Flows pick their own model and are not changed here.</p>
        <p role="status" className="settings-saved">{status}</p>
        {data.routerStatus !== undefined || data.routerError ? (
          <ModelRoutingControls
            routerStatus={data.routerStatus}
            routerError={data.routerError}
            readOnly={readOnlyRouting}
            onSaveSettings={data.updateRouterSettings}
            onProbeEndpoints={data.probeEndpoints}
          />
        ) : null}
      </PageSection>
    </div>
  );
}
