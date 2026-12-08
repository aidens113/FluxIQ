"use client";

import { useEffect, useState } from "react";
import { Button, Field, InlineNotice, Modal } from "../../../../../features/panel-kit";
import { computeRequest, newOperationKey } from "./compute-request";
import { ComputeRequestError } from "./compute-request-error";
import { poolBodyOf } from "./pool-form";
import type { PoolForm } from "./pool-form";
import { runComputeAction } from "./run-compute-action";
import type { CloudAccountRow, MachineType } from "./types";

/** Make or change a pool. A provisioned pool picks a verified cloud account, a region and a machine type the account offers. */
export function PoolDialog(props: { initial: PoolForm; accounts: CloudAccountRow[]; onClose(): void; onSaved(): void }) {
  const [form, setForm] = useState(props.initial);
  const [types, setTypes] = useState<MachineType[]>([]);
  const [typesProblem, setTypesProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [key] = useState(newOperationKey);
  const set = (change: Partial<PoolForm>) => setForm((current) => ({ ...current, ...change }));
  const account = props.accounts.find((item) => item.cloudAccountId === form.cloudAccountId);
  const verified = props.accounts.filter((item) => item.status === "verified");

  useEffect(() => {
    if (form.kind !== "provisioned" || form.cloudAccountId === "" || !/^[a-z0-9-]{2,40}$/u.test(form.region)) {
      setTypes([]);
      return undefined;
    }
    const controller = new AbortController();
    async function find() {
      try {
        const answer = await computeRequest<{ machineTypes: MachineType[] }>("GET", `/cloud-accounts/${encodeURIComponent(form.cloudAccountId)}/machine-types?region=${encodeURIComponent(form.region)}`, { signal: controller.signal });
        setTypes(answer.machineTypes);
        setTypesProblem(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        setTypes([]);
        setTypesProblem(error instanceof ComputeRequestError ? error.message : "The machine types could not be listed.");
      }
    }
    void find();
    return () => controller.abort();
  }, [form.kind, form.cloudAccountId, form.region]);

  async function save() {
    const built = poolBodyOf(form, account?.provider ?? "");
    if (!built.ok) {
      setFailure(built.error);
      return;
    }
    setBusy(true);
    setFailure(null);
    const result = await runComputeAction(() => computeRequest("PUT", "/pools", { key, body: built.body }));
    setBusy(false);
    if (!result.ok) setFailure(result.message);
    else props.onSaved();
  }

  return (
    <Modal title={form.poolId === null ? "Add a pool" : "Edit pool"} description={form.kind === "enrolled" ? "Machines you add yourself." : "Machines FluxIQ makes in your cloud account when they are needed."} onClose={props.onClose}>
      <Field label="Name"><input value={form.name} onChange={(event) => set({ name: event.target.value })} /></Field>
      {form.poolId === null ? (
        <Field label="Kind"><select value={form.kind} onChange={(event) => set({ kind: event.target.value as PoolForm["kind"] })}>
          <option value="enrolled">Machines I add</option>
          <option value="provisioned">Machines made in my cloud account</option>
        </select></Field>
      ) : null}
      {form.kind === "provisioned" ? (
        <>
          <Field label="Cloud account"><select value={form.cloudAccountId} onChange={(event) => set({ cloudAccountId: event.target.value, machineType: "" })}>
            <option value="">Choose an account</option>
            {verified.map((item) => <option key={item.cloudAccountId} value={item.cloudAccountId}>{item.name}</option>)}
          </select></Field>
          {verified.length === 0 ? <InlineNotice tone="info" message="Connect and verify a cloud account first." /> : null}
          <Field label="Region"><input value={form.region} onChange={(event) => set({ region: event.target.value, machineType: "" })} placeholder="us-east-1" /></Field>
          <Field label="Machine type">
            {types.length > 0
              ? <select value={form.machineType} onChange={(event) => set({ machineType: event.target.value })}><option value="">Choose a machine type</option>{types.map((type) => <option key={type.id} value={type.id}>{type.id}: {type.cpus} CPUs, {Math.round(type.memoryBytes / 1e9)} GB</option>)}</select>
              : <input value={form.machineType} onChange={(event) => set({ machineType: event.target.value })} placeholder="Choose an account and region first" />}
          </Field>
          {typesProblem !== null ? <InlineNotice tone="warning" message={typesProblem} /> : null}
          <Field label="Disk per machine (GB)"><input inputMode="decimal" value={form.diskGb} onChange={(event) => set({ diskGb: event.target.value })} /></Field>
          <Field label="When a machine is not needed"><select value={form.whenUnneeded} onChange={(event) => set({ whenUnneeded: event.target.value as PoolForm["whenUnneeded"] })}>
            <option value="stop">Stop it</option>
            <option value="delete">Delete it</option>
          </select></Field>
        </>
      ) : null}
      <Field label="Fewest hosts"><input inputMode="numeric" value={form.min} onChange={(event) => set({ min: event.target.value })} /></Field>
      <Field label="Most hosts"><input inputMode="numeric" value={form.max} onChange={(event) => set({ max: event.target.value })} /></Field>
      <Field label="Spare room" hint="Cloud browsers' worth of room kept free so new ones start at once."><input inputMode="numeric" value={form.headroom} onChange={(event) => set({ headroom: event.target.value })} /></Field>
      <Field label="Quiet period (minutes)" hint="How long a host stays empty before it is stopped."><input inputMode="numeric" value={form.quietPeriodMinutes} onChange={(event) => set({ quietPeriodMinutes: event.target.value })} /></Field>
      <Field label="Who shares a host"><select value={form.tenancy} onChange={(event) => set({ tenancy: event.target.value as PoolForm["tenancy"] })}>
        <option value="shared">Several workspaces share a host</option>
        <option value="one-workspace-per-host">One workspace per host</option>
      </select></Field>
      <details>
        <summary>Advanced</summary>
        <Field label="Kept back on each host: memory (GB)"><input inputMode="decimal" value={form.reserveMemoryGb} onChange={(event) => set({ reserveMemoryGb: event.target.value })} /></Field>
        <Field label="Kept back on each host: CPUs"><input inputMode="decimal" value={form.reserveCpus} onChange={(event) => set({ reserveCpus: event.target.value })} /></Field>
        <Field label="Kept back on each host: disk (GB)"><input inputMode="decimal" value={form.reserveDiskGb} onChange={(event) => set({ reserveDiskGb: event.target.value })} /></Field>
        <Field label="Private networks cloud browsers may reach" hint="Leave empty to keep them away from your internal network. Example: 10.0.0.0/8, separated by commas."><input value={form.privateRanges} onChange={(event) => set({ privateRanges: event.target.value })} /></Field>
      </details>
      {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
      <div className="modal-actions">
        <Button onClick={props.onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>Save pool</Button>
      </div>
    </Modal>
  );
}
