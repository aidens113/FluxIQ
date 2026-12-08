"use client";

import { useMemo, useState } from "react";
import { AlertDialog, Button, DataTable, Field, InlineNotice, PageSection, StatusChip } from "../../../../../features/panel-kit";
import { computeRequest, newOperationKey } from "./compute-request";
import { formatAge, formatBytes } from "./format";
import { HostDetail } from "./HostDetail";
import { HOST_STATUSES, hostStatus, hostStatusTone } from "./host-status";
import type { HostStatus } from "./host-status";
import { runComputeAction } from "./run-compute-action";
import type { HostRow } from "./types";

/** The compute hosts: search, a status filter, each host's detail, and Drain, Update and Remove. */
export function HostsSection(props: { hosts: HostRow[]; nowMs: number; onChanged(): void; onAdd(): void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HostStatus | "all">("all");
  const [detail, setDetail] = useState<string | null>(null);
  const [removing, setRemoving] = useState<HostRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return props.hosts.filter((host) => {
      if (filter !== "all" && hostStatus(host) !== filter) return false;
      return needle === "" || [host.facts.name, host.hostId, host.poolName, host.joinedFrom].some((text) => text.toLowerCase().includes(needle));
    });
  }, [props.hosts, query, filter]);

  async function change(host: HostRow, action: "drain" | "resume" | "update" | "remove") {
    setBusy(`${action}:${host.hostId}`);
    setFailure(null);
    const id = encodeURIComponent(host.hostId);
    const key = newOperationKey();
    const result = await runComputeAction(() => action === "remove"
      ? computeRequest("DELETE", `/hosts/${id}`, { key })
      : action === "update"
        ? computeRequest("POST", `/hosts/${id}/update`, { key, body: {} })
        : computeRequest("POST", `/hosts/${id}/drain`, { key, body: { draining: action === "drain" } }));
    setBusy(null);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setRemoving(null);
    props.onChanged();
  }

  const detailHost = detail === null ? undefined : props.hosts.find((host) => host.hostId === detail);
  return (
    <PageSection title="Compute hosts" description="The machines that run your cloud browsers." actions={<Button variant="primary" onClick={props.onAdd}>Add a compute host</Button>}>
      <div className="compute-toolbar">
        <Field label="Search hosts"><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, pool or address" /></Field>
        <Field label="Status"><select value={filter} onChange={(event) => setFilter(event.target.value as HostStatus | "all")}>
          <option value="all">All</option>
          {HOST_STATUSES.map((status) => <option key={status} value={status}>{status[0]!.toUpperCase() + status.slice(1)}</option>)}
        </select></Field>
      </div>
      {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
      <DataTable
        label="Compute hosts"
        columns={["Name", "Pool", "Status", "Cloud browsers", "In use", "Last seen", "Actions"]}
        rowKeys={shown.map((host) => host.hostId)}
        empty={props.hosts.length === 0 ? "No compute hosts yet. Add one to run cloud browsers on your own machines." : "No host matches."}
        rows={shown.map((host) => {
          const status = hostStatus(host);
          return [
            <Button key="open" variant="ghost" onClick={() => setDetail(host.hostId)}>{host.facts.name || host.hostId}</Button>,
            host.poolName,
            <StatusChip key="status" tone={hostStatusTone(status)} label={status} />,
            String(host.environmentIds.length),
            `${host.inUse.cpus} CPUs, ${formatBytes(host.inUse.memoryBytes)}`,
            formatAge(host.lastSeenAtMs, props.nowMs),
            <span key="actions" className="compute-row-actions">
              <Button size="compact" busy={busy === `${host.draining ? "resume" : "drain"}:${host.hostId}`} onClick={() => void change(host, host.draining ? "resume" : "drain")}>{host.draining ? "Resume" : "Drain"}</Button>
              <Button size="compact" busy={busy === `update:${host.hostId}`} disabled={!host.needsUpdate} onClick={() => void change(host, "update")}>Update</Button>
              <Button size="compact" variant="danger" onClick={() => setRemoving(host)}>Remove</Button>
            </span>
          ];
        })}
      />
      {detailHost !== undefined ? <HostDetail host={detailHost} nowMs={props.nowMs} onClose={() => setDetail(null)} /> : null}
      {removing !== null ? (
        <AlertDialog
          danger
          title="Remove this compute host?"
          description="Its cloud browsers stop and start again on other hosts when there is room. The host can only come back by joining again with a new token."
          objectLabel={removing.facts.name || removing.hostId}
          confirmLabel="Remove host"
          busy={busy === `remove:${removing.hostId}`}
          onCancel={() => setRemoving(null)}
          onConfirm={() => void change(removing, "remove")}
        />
      ) : null}
    </PageSection>
  );
}
