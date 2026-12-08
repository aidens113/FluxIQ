"use client";

import { KeyValue, Modal } from "../../../../../features/panel-kit";
import { formatAge, formatBytes, formatMoment } from "./format";
import { HostActivity } from "./HostActivity";
import { hostStatus } from "./host-status";
import type { HostRow } from "./types";

function resources(value: { memoryBytes: number; cpus: number } | null): string {
  return value === null ? "Not confirmed yet" : `${value.cpus} CPUs, ${formatBytes(value.memoryBytes)} memory`;
}

/** One compute host in full: where it joined from, its machine, what it holds and what happened on it. */
export function HostDetail(props: { host: HostRow; nowMs: number; onClose(): void }) {
  const { host } = props;
  return (
    <Modal title={host.facts.name || host.hostId} description={`Compute host ${host.hostId}`} onClose={props.onClose}>
      <KeyValue rows={[
        ["Status", hostStatus(host)],
        ["Host id", host.hostId],
        ["Pool", host.poolName],
        ["Joined from", host.joinedFrom],
        ["Joined", formatMoment(host.joinedAtMs)],
        ["Last seen", `${formatMoment(host.lastSeenAtMs)} (${formatAge(host.lastSeenAtMs, props.nowMs)})`],
        ["Operating system", `${host.facts.os} ${host.facts.arch}`],
        ["Docker", host.facts.dockerVersion],
        ["Agent", host.facts.agentVersion + (host.needsUpdate ? " (an update is available)" : "")],
        ["Machine reports", resources(host.facts.reported)],
        ["Confirmed for use", resources(host.confirmed)],
        ["In use now", `${host.inUse.cpus} CPUs, ${formatBytes(host.inUse.memoryBytes)} memory`],
        ["Cloud browsers", host.environmentIds.length === 0 ? "None running" : host.environmentIds.join(", ")]
      ]} />
      {host.suspectReason !== null ? <p role="alert">This host must join again: {host.suspectReason}</p> : null}
      <h3>Recent activity</h3>
      <HostActivity hostId={host.hostId} />
    </Modal>
  );
}
