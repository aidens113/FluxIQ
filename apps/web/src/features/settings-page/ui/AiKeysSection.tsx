"use client";

import { useEffect, useState } from "react";
import type { ModelKeyHostAction } from "@fluxiq/ui-components";
import { ModelKeyCardView, type PanelModelKeysPort } from "../../model-keys";
import { Button, InlineNotice, PageSection } from "../../panel-kit";
import type { SettingsData } from "../data";
import { groupedCatalogProviders, keyRows, type KeyRow } from "../model";
import { KeyList } from "./KeyList";
import { KeyRouterMetaForm } from "./KeyRouterMetaForm";
import { RemoveKeyConfirm } from "./RemoveKeyConfirm";
import { ReplaceKeyForm } from "./ReplaceKeyForm";
import { useLiveDefaultNotice } from "./use-live-default-notice";

const when = (ms: number) => new Date(ms).toLocaleString();
const UPDATE_NOTE = "Ask whoever runs this FluxIQ to update it, then open it again.";

/**
 * Settings > AI keys (`#ai-keys`): one box holding the shared key card (all 27 grouped providers, keyless local
 * support, Cloudflare account ID, custom endpoints), Core's live key health/usage badges, inline Test key /
 * Discover models / Routing metadata controls, and the person's keys.
 */
export function AiKeysSection(props: { data: SettingsData; port: PanelModelKeysPort; sharing: boolean; selectedId: string; onSelect(keyId: string): void }) {
  const { data, port } = props;
  const [removing, setRemoving] = useState("");
  const [replacing, setReplacing] = useState("");
  const [routingKeyId, setRoutingKeyId] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const { reload } = data;
  useEffect(() => port.onChange(() => void reload()), [port, reload]);
  const choosesDefault = data.choices.mayChoose !== false;
  const rows = keyRows(data.keys, data.choices.defaultKeyId, when, data.routerStatus?.keys).map((row) =>
    choosesDefault || row.id === data.choices.defaultKeyId ? row : { ...row, isDefault: false }
  );
  const removeTarget = rows.find((row) => row.id === removing);
  const replaceTarget = rows.find((row) => row.id === replacing);
  const routingTarget = rows.find((row) => row.id === routingKeyId);
  const catalogGroups = groupedCatalogProviders();

  async function makeDefault(keyId: string, done = "Default key changed.") {
    setBusy(true);
    const failure = await data.setDefault(keyId);
    setBusy(false);
    setStatus(failure || done);
  }
  async function offer(keyId: string, offered: boolean) {
    setBusy(true);
    const failure = await data.offer(keyId, offered);
    setBusy(false);
    setStatus(failure || (offered ? "Offered to the workspace." : "No longer offered to the workspace."));
  }
  async function runProbe(keyId: string) {
    if (!data.probeKey) return;
    setBusy(true);
    setStatus("Testing key…");
    const result = await data.probeKey(keyId);
    setBusy(false);
    setStatus(result.detail);
  }
  async function runDiscover(row: KeyRow) {
    if (!data.discoverModels || !row.providerId) return;
    setBusy(true);
    setStatus(`Discovering models for ${row.provider}…`);
    const result = await data.discoverModels(row.providerId, row.id);
    setBusy(false);
    setStatus(result.detail);
  }
  function startChange(change: "remove" | "replace" | "routing", keyId: string) {
    setStatus("");
    setRemoving(change === "remove" ? keyId : "");
    setReplacing(change === "replace" ? keyId : "");
    setRoutingKeyId(change === "routing" ? keyId : "");
  }
  function onCardAction(action: ModelKeyHostAction) {
    if (action === "change-model") {
      const target = document.getElementById("assistant-model");
      target?.scrollIntoView({ block: "start" });
      target?.querySelector("select")?.focus();
    } else if (action === "try-now") port.notify();
    else if (action === "how-to-update") setStatus(UPDATE_NOTE);
  }
  const notice = useLiveDefaultNotice(data.choices.defaultNotice, data.keys, data.choices.defaultKeyId);
  const canEditRouting = choosesDefault && data.updateKeyRouterMeta !== undefined;

  return (
    <div id="ai-keys">
      <PageSection title="AI keys" description="FluxIQ uses an AI key to understand and build what you ask. It keeps the key and never shows it again.">
        <div className="settings-keybox">
          <ModelKeyCardView port={port} variant="full" onAction={onCardAction} />
          {notice ? <InlineNotice tone="warning" message={notice} /> : null}
          {choosesDefault ? null : <InlineNotice tone="info" message="This workspace’s owner chooses its default key." />}
          {props.sharing ? <InlineNotice tone="info" message="Your keys pay only for your own messages. Offer one to the workspace to let it pay for other people’s too, once an owner or administrator chooses it as the workspace’s key." /> : null}
          <KeyList
            rows={rows}
            selectedId={props.selectedId}
            busy={busy}
            onSelect={props.onSelect}
            onDefault={choosesDefault ? (id) => void makeDefault(id) : undefined}
            onOffer={props.sharing ? (id, offered) => void offer(id, offered) : undefined}
            onProbeKey={data.probeKey ? (id) => void runProbe(id) : undefined}
            onDiscoverModels={data.discoverModels ? (row) => void runDiscover(row) : undefined}
            onEditRouting={canEditRouting ? (id) => startChange("routing", id) : undefined}
            onReplace={(id) => startChange("replace", id)}
            onRemove={(id) => startChange("remove", id)}
          />
          {props.sharing && choosesDefault ? <WorkspaceKeyLine data={data} rows={rows} busy={busy} onChoose={(id) => void makeDefault(id, "Chosen as the workspace’s key.")} /> : null}
          {routingTarget && data.updateKeyRouterMeta ? (
            <KeyRouterMetaForm
              key={routingTarget.id}
              row={routingTarget}
              onSave={async (meta) => {
                const failure = await data.updateKeyRouterMeta!(routingTarget.id, meta);
                if (!failure) {
                  setRoutingKeyId("");
                  setStatus(`Updated routing for ${routingTarget.name}.`);
                  port.notify();
                }
                return failure;
              }}
              onCancel={() => setRoutingKeyId("")}
            />
          ) : null}
          {replaceTarget ? (
            <ReplaceKeyForm
              key={replaceTarget.id}
              keyName={replaceTarget.name}
              onReplace={async (value) => {
                const failure = await data.replace(replaceTarget.id, value);
                if (!failure) {
                  setStatus(`Replaced ${replaceTarget.name}.`);
                  port.notify();
                }
                return failure;
              }}
              onDone={() => setReplacing("")}
              onCancel={() => setReplacing("")}
            />
          ) : null}
          {removeTarget ? (
            <RemoveKeyConfirm
              key={removeTarget.id}
              keyName={removeTarget.name}
              onCancel={() => setRemoving("")}
              onRemove={async () => {
                const outcome = await data.remove(removeTarget.id);
                if (outcome.kind === "removed") {
                  setRemoving("");
                  setStatus(`Removed ${removeTarget.name}.`);
                  port.notify();
                }
                return outcome;
              }}
            />
          ) : null}
        </div>
        <details className="settings-provider-catalog">
          <summary>Supported providers ({catalogGroups.reduce((sum, group) => sum + group.entries.length, 0)})</summary>
          <div className="settings-provider-groups">
            {catalogGroups.map((group) => (
              <div key={group.id} className="settings-provider-group">
                <h3>{group.label}</h3>
                <ul>
                  {group.entries.map((entry) => (
                    <li key={entry.id}>
                      <span>{entry.displayName}</span>
                      <span className="settings-muted">
                        {entry.keyPolicy === "none" ? "no key needed" : entry.keyPolicy === "optional" ? "optional key" : entry.supportsFreeTier ? "free tier" : "key required"}
                        {entry.requiresAccountId ? " · account ID" : ""}
                      </span>
                      {entry.keyUrl ? <a href={entry.keyUrl} target="_blank" rel="noopener noreferrer">Get key</a> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
        <p role="status" className="settings-saved">{status}</p>
      </PageSection>
    </div>
  );
}

/**
 * For a person who chooses the workspace's keys: whether the key in use pays for other people's messages. It does
 * only once it is chosen as the workspace's key and its holder offered it; nothing is shared automatically.
 */
function WorkspaceKeyLine(props: { data: SettingsData; rows: readonly KeyRow[]; busy: boolean; onChoose(keyId: string): void }) {
  const { choices } = props.data;
  const usedId = choices.assistantKeyId ?? choices.defaultKeyId ?? props.rows.find((row) => row.isDefault)?.id ?? null;
  if (!usedId) return null;
  const name = props.data.keys.find((key) => key.id === usedId)?.name ?? "The default key";
  if (choices.assistantKeyChosen !== true) {
    return (
      <p className="settings-workspace-key">
        No key is chosen to pay for other people&rsquo;s messages yet.{" "}
        {choices.assistantKeyId === null ? <Button disabled={props.busy} onClick={() => props.onChoose(usedId)}>Choose {name} as the workspace&rsquo;s key</Button> : null}
      </p>
    );
  }
  if (choices.assistantKeyOffered !== true) return <p className="settings-workspace-key">{name} is the workspace&rsquo;s key, but the person who added it has not offered it to the workspace, so it pays only for their own messages.</p>;
  return <p className="settings-workspace-key">{name} is the workspace&rsquo;s key and pays for everyone&rsquo;s messages.</p>;
}
