import type { PoolRow } from "./types";

const GB = 1e9;

/** The pool dialog's fields as text, so a person can type half a number. */
export type PoolForm = {
  poolId: string | null;
  name: string;
  kind: "enrolled" | "provisioned";
  min: string;
  max: string;
  headroom: string;
  quietPeriodMinutes: string;
  tenancy: "one-workspace-per-host" | "shared";
  reserveMemoryGb: string;
  reserveCpus: string;
  reserveDiskGb: string;
  privateRanges: string;
  cloudAccountId: string;
  region: string;
  machineType: string;
  diskGb: string;
  whenUnneeded: "stop" | "delete";
};

export function emptyPoolForm(kind: "enrolled" | "provisioned"): PoolForm {
  return { poolId: null, name: "", kind, min: "0", max: "4", headroom: "1", quietPeriodMinutes: "10", tenancy: "shared", reserveMemoryGb: "1", reserveCpus: "1", reserveDiskGb: "5", privateRanges: "", cloudAccountId: "", region: "", machineType: "", diskGb: "50", whenUnneeded: "stop" };
}

export function poolFormOf(pool: PoolRow): PoolForm {
  return {
    poolId: pool.poolId, name: pool.name, kind: pool.kind, min: String(pool.min), max: String(pool.max), headroom: String(pool.headroom), quietPeriodMinutes: String(pool.quietPeriodMinutes), tenancy: pool.tenancy,
    reserveMemoryGb: String(pool.hostReserve.memoryBytes / GB), reserveCpus: String(pool.hostReserve.cpus), reserveDiskGb: String(pool.hostReserve.diskBytes / GB), privateRanges: pool.allowPrivateRanges.join(", "),
    cloudAccountId: pool.machines?.cloudAccountId ?? "", region: pool.machines?.region ?? "", machineType: pool.machines?.machineType ?? "", diskGb: String((pool.machines?.diskBytes ?? 50 * GB) / GB), whenUnneeded: pool.machines?.whenUnneeded ?? "stop"
  };
}

/** The request body for a pool, or the first thing wrong with the form in plain words. */
export function poolBodyOf(form: PoolForm, provider: string): { ok: true; body: Record<string, unknown> } | { ok: false; error: string } {
  const whole = (text: string) => (/^\d+$/u.test(text.trim()) ? Number(text) : null);
  const amount = (text: string) => (text.trim() !== "" && Number.isFinite(Number(text)) && Number(text) >= 0 ? Number(text) : null);
  const min = whole(form.min);
  const max = whole(form.max);
  const headroom = whole(form.headroom);
  const quiet = whole(form.quietPeriodMinutes);
  const memory = amount(form.reserveMemoryGb);
  const cpus = amount(form.reserveCpus);
  const disk = amount(form.reserveDiskGb);
  if (form.name.trim() === "") return { ok: false, error: "Give the pool a name." };
  if (min === null || max === null || max < min) return { ok: false, error: "The most hosts must be a whole number, no smaller than the fewest." };
  if (headroom === null || quiet === null) return { ok: false, error: "Spare room and the quiet period are whole numbers." };
  if (memory === null || cpus === null || disk === null) return { ok: false, error: "Reserved memory, CPUs and disk are numbers." };
  const ranges = form.privateRanges.split(",").map((range) => range.trim()).filter((range) => range !== "");
  const body: Record<string, unknown> = {
    ...(form.poolId === null ? {} : { poolId: form.poolId }), name: form.name.trim(), kind: form.kind, min, max, headroom, quietPeriodMinutes: quiet, tenancy: form.tenancy,
    hostReserve: { memoryBytes: memory * GB, cpus, diskBytes: disk * GB }, allowPrivateRanges: ranges
  };
  if (form.kind === "provisioned") {
    const machineDisk = amount(form.diskGb);
    if (form.cloudAccountId === "" || form.region.trim() === "" || form.machineType === "" || machineDisk === null || machineDisk <= 0) return { ok: false, error: "Choose the cloud account, a region, a machine type and a disk size." };
    body.machines = { provider, cloudAccountId: form.cloudAccountId, region: form.region.trim(), machineType: form.machineType, diskBytes: machineDisk * GB, whenUnneeded: form.whenUnneeded };
  }
  return { ok: true, body };
}
