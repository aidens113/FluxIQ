"use client";

import { useId } from "react";
import { Button, StatusChip } from "../../panel-kit";
import { keyHealthBadge, type KeyRow } from "../model";

function formatUsage(row: KeyRow): string | null {
  if (!row.health) return null;
  const parts: string[] = [];
  if (row.health.rpmUsed > 0 || row.rpmLimit) {
    parts.push(row.rpmLimit ? `RPM ${row.health.rpmUsed}/${row.rpmLimit}` : `RPM ${row.health.rpmUsed}`);
  }
  if (row.health.rpdUsed > 0 || row.rpdLimit) {
    parts.push(row.rpdLimit ? `RPD ${row.health.rpdUsed}/${row.rpdLimit}` : `RPD ${row.health.rpdUsed}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function billingLabel(billingClass: KeyRow["billingClass"]): string | null {
  if (billingClass === "free") return "Free";
  if (billingClass === "paid") return "Paid";
  if (billingClass === "local") return "Local";
  return null;
}

/**
 * The model keys: pick one to look at, inspect health/billing/usage, run inline key probes or model discovery,
 * edit router scheduling metadata, make one the default, offer one's own to the workspace (only where the
 * workspace has other people), replace one, or start removing one.
 */
export function KeyList(props: {
  rows: readonly KeyRow[];
  selectedId: string;
  busy: boolean;
  onSelect(keyId: string): void;
  onDefault?: ((keyId: string) => void) | undefined;
  onOffer?: ((keyId: string, offered: boolean) => void) | undefined;
  onProbeKey?: ((keyId: string) => void) | undefined;
  onDiscoverModels?: ((row: KeyRow) => void) | undefined;
  onEditRouting?: ((keyId: string) => void) | undefined;
  onReplace(keyId: string): void;
  onRemove(keyId: string): void;
}) {
  const { onOffer, onDefault, onProbeKey, onDiscoverModels, onEditRouting } = props;
  const legendId = useId();
  if (props.rows.length === 0) return null;
  return (
    <div className="settings-keys" role="group" aria-labelledby={legendId}>
      <p id={legendId} className="settings-keys-legend">{onDefault ? "Your AI keys. The default key is the one the assistant and new Flows use." : "Your AI keys."}</p>
      <ul>
        {props.rows.map((row) => {
          const badge = row.health ? keyHealthBadge(row.health, row.status === "On") : { tone: row.status === "On" ? "ok" as const : "neutral" as const, label: row.status === "On" ? "Turned on" : "Turned off" };
          const billing = billingLabel(row.billingClass);
          const usage = formatUsage(row);
          return (
            <li key={row.id} data-selected={row.id === props.selectedId} data-default={row.isDefault}>
              <div className="settings-key-main">
                <button type="button" className="settings-key-name" aria-pressed={row.id === props.selectedId} onClick={() => props.onSelect(row.id)}>{row.name}</button>
                <span className="settings-key-facts">
                  <span>{row.provider}</span>
                  <StatusChip tone={badge.tone} label={badge.label} />
                  {billing ? <StatusChip tone={row.billingClass === "paid" ? "neutral" : "active"} label={billing} /> : null}
                  {row.priority !== undefined ? <span>P{row.priority}</span> : null}
                  {row.quotaGroup ? <span>group: {row.quotaGroup}</span> : null}
                  {usage ? <span>{usage}</span> : null}
                  {row.lastUsed ? <span>last used {row.lastUsed}</span> : null}
                </span>
                {row.health?.lastError ? <span className="settings-key-error">{row.health.lastError}</span> : null}
              </div>
              <div className="settings-key-options" hidden={!(onDefault || row.isDefault || (onOffer && (row.heldByYou || row.offered)))}>
                {onDefault ? (
                  <label className="settings-key-default">
                    <input type="radio" name="default-key" checked={row.isDefault} disabled={props.busy || row.status === "Off"} onChange={() => onDefault(row.id)} aria-label={`Make ${row.name} the default key`} />
                    <span>Default</span>
                  </label>
                ) : row.isDefault ? <span className="settings-key-default">Default</span> : null}
                {onOffer && row.heldByYou ? (
                  <label className="settings-key-offer">
                    <input type="checkbox" checked={row.offered} disabled={props.busy || (row.status === "Off" && !row.offered)} onChange={(event) => onOffer(row.id, event.target.checked)} aria-label={`Offer ${row.name} to the workspace`} />
                    <span>Offer to the workspace</span>
                  </label>
                ) : onOffer && !row.heldByYou && row.offered ? <span className="settings-key-offer">Offered to the workspace</span> : null}
              </div>
              <div className="settings-key-buttons">
                {onProbeKey ? <Button disabled={props.busy} onClick={() => onProbeKey(row.id)} aria-label={`Test ${row.name}`}>Test key</Button> : null}
                {onDiscoverModels && row.providerId ? <Button disabled={props.busy} onClick={() => onDiscoverModels(row)} aria-label={`Discover models for ${row.name}`}>Discover models</Button> : null}
                {onEditRouting ? <Button disabled={props.busy} onClick={() => onEditRouting(row.id)} aria-label={`Routing for ${row.name}`}>Routing</Button> : null}
                <Button disabled={props.busy} onClick={() => props.onReplace(row.id)} aria-label={`Replace ${row.name}`}>Replace</Button>
                <Button disabled={props.busy} onClick={() => props.onRemove(row.id)} aria-label={`Remove ${row.name}`}>Remove</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
