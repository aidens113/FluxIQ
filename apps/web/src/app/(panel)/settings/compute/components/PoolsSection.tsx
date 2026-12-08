"use client";

import { useState } from "react";
import { AlertDialog, Button, DataTable, InlineNotice, PageSection, StatusChip } from "../../../../../features/panel-kit";
import { computeRequest, newOperationKey } from "./compute-request";
import { PoolDialog } from "./PoolDialog";
import { emptyPoolForm, poolFormOf } from "./pool-form";
import type { PoolForm } from "./pool-form";
import { runComputeAction } from "./run-compute-action";
import type { CloudAccountRow, HostRow, PoolRow } from "./types";

/** The pools: a table and an edit dialog. A pool from the server's file is shown and cannot be changed here. */
export function PoolsSection(props: { pools: PoolRow[]; hosts: HostRow[]; accounts: CloudAccountRow[]; onChanged(): void }) {
  const [editing, setEditing] = useState<PoolForm | null>(null);
  const [deleting, setDeleting] = useState<PoolRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function saved() {
    setEditing(null);
    props.onChanged();
  }

  async function remove(pool: PoolRow) {
    setBusy(true);
    setFailure(null);
    const result = await runComputeAction(() => computeRequest("DELETE", `/pools/${encodeURIComponent(pool.poolId)}?kind=${pool.kind}`, { key: newOperationKey() }));
    setBusy(false);
    setDeleting(null);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    props.onChanged();
  }

  return (
    <PageSection title="Pools" description="Hosts are grouped into pools. Cloud browsers are placed on a pool's hosts in the order set here." actions={<Button onClick={() => setEditing(emptyPoolForm("enrolled"))}>Add a pool</Button>}>
      {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
      <DataTable
        label="Pools"
        columns={["Name", "Kind", "Hosts", "Size", "Source", "Actions"]}
        rowKeys={props.pools.map((pool) => pool.poolId)}
        empty="No pools yet."
        rows={props.pools.map((pool) => [
          pool.name,
          pool.kind === "enrolled" ? "Machines you add" : "Made in your cloud account",
          String(props.hosts.filter((host) => host.poolId === pool.poolId).length),
          `${pool.min} to ${pool.max}`,
          pool.source === "file" ? <StatusChip key="source" tone="neutral" label="From the server file" title="Change it in the server's file" /> : "This panel",
          pool.source === "file" ? "Read-only" : (
            <span key="actions" className="compute-row-actions">
              <Button size="compact" onClick={() => setEditing(poolFormOf(pool))}>Edit</Button>
              <Button size="compact" variant="danger" onClick={() => setDeleting(pool)}>Delete</Button>
            </span>
          )
        ])}
      />
      {editing !== null ? <PoolDialog initial={editing} accounts={props.accounts} onClose={() => setEditing(null)} onSaved={saved} /> : null}
      {deleting !== null ? (
        <AlertDialog danger title="Delete this pool?" description="Only a pool with no hosts can be deleted." objectLabel={deleting.name} confirmLabel="Delete pool" busy={busy} onCancel={() => setDeleting(null)} onConfirm={() => void remove(deleting)} />
      ) : null}
    </PageSection>
  );
}
