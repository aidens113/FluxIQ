"use client";

import { Button, EmptyState, StatusChip } from "../../panel-kit";
import type { ApiKeyRow } from "./api";

/**
 * The person's API keys: each one's id (the one `fluxiq init` prints), when it was added, when a program last
 * used it, and whether it still works. Only a working key has a Revoke button. No row carries key material.
 */
export function ApiKeyList(props: { keys: readonly ApiKeyRow[]; busy: boolean; when(ms: number): string; onRevoke(keyId: string): void }) {
  if (props.keys.length === 0) return <EmptyState title="You have no API keys here yet" description="Make a key to let a program connect to this FluxIQ." />;
  const ordered = [...props.keys.filter((key) => key.revokedAtMs === null), ...props.keys.filter((key) => key.revokedAtMs !== null)];
  return (
    <div className="settings-keys settings-api-keys" role="group" aria-label="Your API keys">
      <ul>
        {ordered.map((key) => (
          <li key={key.keyId} data-revoked={key.revokedAtMs !== null}>
            <div className="settings-key-main">
              <code className="settings-api-key-id">{key.keyId}</code>
              <span className="settings-key-facts">
                <span>added {props.when(key.createdAtMs)}</span>
                <span>{key.lastUsedAtMs === null ? "not used yet" : `last used ${props.when(key.lastUsedAtMs)}`}</span>
                {key.revokedAtMs === null
                  ? <StatusChip tone="ok" label="Working" />
                  : <StatusChip tone="neutral" label={`Revoked ${props.when(key.revokedAtMs)}`} />}
              </span>
            </div>
            {key.revokedAtMs === null ? (
              <div className="settings-key-buttons">
                <Button disabled={props.busy} onClick={() => props.onRevoke(key.keyId)} aria-label={`Revoke ${key.keyId}`}>Revoke</Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
