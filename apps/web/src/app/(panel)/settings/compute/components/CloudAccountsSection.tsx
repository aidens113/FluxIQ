"use client";

import { useState } from "react";
import { AlertDialog, Button, DataTable, InlineNotice, PageSection, StatusChip } from "../../../../../features/panel-kit";
import { computeRequest, newOperationKey } from "./compute-request";
import { ConnectAccountModal } from "./ConnectAccountModal";
import { PoolDialog } from "./PoolDialog";
import { emptyPoolForm } from "./pool-form";
import type { PoolForm } from "./pool-form";
import { runComputeAction } from "./run-compute-action";
import type { CloudAccountRow } from "./types";

const CLOUDS: Record<string, string> = { aws: "Amazon Web Services", gcp: "Google Cloud", azure: "Microsoft Azure", fake: "Test cloud" };

/** Cloud accounts: connect one, check it, use it for compute (a provisioned pool), or remove it. Never shows a key. */
export function CloudAccountsSection(props: { accounts: CloudAccountRow[]; onChanged(): void }) {
  const [connecting, setConnecting] = useState(false);
  const [removing, setRemoving] = useState<CloudAccountRow | null>(null);
  const [usePool, setUsePool] = useState<PoolForm | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  function usePoolSaved() {
    setUsePool(null);
    props.onChanged();
  }

  async function check(account: CloudAccountRow) {
    setBusy(`check:${account.cloudAccountId}`);
    setFailure(null);
    const result = await runComputeAction(() => computeRequest("POST", `/cloud-accounts/${encodeURIComponent(account.cloudAccountId)}/verify`, { key: newOperationKey(), body: {} }));
    setBusy(null);
    if (!result.ok) setFailure(result.message);
    props.onChanged();
  }

  async function remove(account: CloudAccountRow) {
    setBusy(`remove:${account.cloudAccountId}`);
    setFailure(null);
    const result = await runComputeAction(() => computeRequest("DELETE", `/cloud-accounts/${encodeURIComponent(account.cloudAccountId)}`, { key: newOperationKey() }));
    setBusy(null);
    setRemoving(null);
    if (!result.ok) setFailure(result.message);
    else props.onChanged();
  }

  return (
    <PageSection title="Cloud accounts" description="Let FluxIQ make compute hosts in your own cloud account, and stop them when they are not needed." actions={<Button onClick={() => setConnecting(true)}>Connect a cloud account</Button>}>
      {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
      <DataTable
        label="Cloud accounts"
        columns={["Name", "Cloud", "Connected by", "Status", "Actions"]}
        rowKeys={props.accounts.map((account) => account.cloudAccountId)}
        empty="No cloud accounts connected."
        rows={props.accounts.map((account) => [
          account.name,
          CLOUDS[account.provider] ?? account.provider,
          account.method === "role" ? "A role" : account.hasAccessKey ? "An access key (sealed)" : "An access key",
          <StatusChip key="status" tone={account.status === "verified" ? "ok" : account.status === "failed" ? "danger" : "active"} label={account.status === "verified" ? "Connected" : account.status === "failed" ? "Not working" : "Waiting"} {...(account.lastError === null ? {} : { title: account.lastError })} />,
          <span key="actions" className="compute-row-actions">
            <Button size="compact" busy={busy === `check:${account.cloudAccountId}`} onClick={() => void check(account)}>Check</Button>
            <Button size="compact" disabled={account.status !== "verified"} onClick={() => setUsePool({ ...emptyPoolForm("provisioned"), name: `${account.name} hosts`, cloudAccountId: account.cloudAccountId })}>Use this account for compute</Button>
            <Button size="compact" variant="danger" onClick={() => setRemoving(account)}>Remove</Button>
          </span>
        ])}
      />
      {connecting ? <ConnectAccountModal onClose={() => setConnecting(false)} onChanged={props.onChanged} /> : null}
      {usePool !== null ? <PoolDialog initial={usePool} accounts={props.accounts} onClose={() => setUsePool(null)} onSaved={usePoolSaved} /> : null}
      {removing !== null ? (
        <AlertDialog danger title="Remove this cloud account?" description="It cannot be removed while a pool uses it. Drain the pool and remove its machines first." objectLabel={removing.name} confirmLabel="Remove account" busy={busy === `remove:${removing.cloudAccountId}`} onCancel={() => setRemoving(null)} onConfirm={() => void remove(removing)} />
      ) : null}
    </PageSection>
  );
}
