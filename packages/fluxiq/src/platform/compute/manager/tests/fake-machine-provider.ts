import type { ComputeMachineAccount, ComputeMachineProvider, ComputeMachineType, ComputeProviderMachine } from "../types.ts";

type Machine = ComputeProviderMachine & { operationId: string | null; joinToken: string | null };

/**
 * A machine provider double with I-MACHINE-PROVIDER's shape (cloud-ops' fake provider is not merged
 * yet). It keeps machines in memory, is idempotent by operation id, and boots a created or started
 * machine through `boot`, which the test wires to a real agent joining with the machine's token.
 */
export class FakeMachineProvider implements ComputeMachineProvider {
  readonly kind = "fake" as const;
  readonly machines = new Map<string, Machine>();
  readonly calls: { call: string; machineId?: string; operationId?: string }[] = [];
  machinesLeft: number | undefined = undefined;
  attests = true;
  private count = 0;

  constructor(private readonly options: {
    types: ComputeMachineType[];
    boot?(machine: { machineId: string; joinToken: string | null }): Promise<void>;
    halt?(machineId: string): Promise<void>;
  }) {}

  async verifyAccount(): Promise<void> {}

  async machineTypes(): Promise<ComputeMachineType[]> {
    return this.options.types;
  }

  async createMachine(_account: ComputeMachineAccount, input: { operationId: string; joinToken: string; tags: Record<string, string> }): Promise<{ machineId: string }> {
    this.calls.push({ call: "create", operationId: input.operationId });
    const existing = [...this.machines.values()].find((machine) => machine.operationId === input.operationId);
    if (existing !== undefined) return { machineId: existing.machineId };
    this.count += 1;
    const machineId = `machine-${this.count}`;
    this.machines.set(machineId, { machineId, state: "running", tags: { ...input.tags }, operationId: input.operationId, joinToken: input.joinToken });
    // A real machine boots after the call returns.
    setImmediate(() => void this.options.boot?.({ machineId, joinToken: input.joinToken }));
    return { machineId };
  }

  async startMachine(_account: ComputeMachineAccount, machineId: string, operationId: string): Promise<void> {
    this.calls.push({ call: "start", machineId, operationId });
    const machine = this.must(machineId);
    if (machine.state === "running") return;
    machine.state = "running";
    await this.options.boot?.({ machineId, joinToken: null });
  }

  async stopMachine(_account: ComputeMachineAccount, machineId: string, operationId: string): Promise<void> {
    this.calls.push({ call: "stop", machineId, operationId });
    const machine = this.must(machineId);
    if (machine.state === "stopped") return;
    machine.state = "stopped";
    await this.options.halt?.(machineId);
  }

  async deleteMachine(_account: ComputeMachineAccount, machineId: string, operationId: string): Promise<void> {
    this.calls.push({ call: "delete", machineId, operationId });
    const machine = this.machines.get(machineId);
    if (machine === undefined) return;
    this.machines.delete(machineId);
    await this.options.halt?.(machineId);
  }

  async listMachines(_account: ComputeMachineAccount, filter: { tags: Record<string, string> }): Promise<ComputeProviderMachine[]> {
    return [...this.machines.values()]
      .filter((machine) => Object.entries(filter.tags).every(([name, value]) => machine.tags[name] === value))
      .map(({ machineId, state, tags }) => ({ machineId, state, tags: { ...tags } }));
  }

  async quota(): Promise<{ machinesLeft?: number }> {
    return this.machinesLeft === undefined ? {} : { machinesLeft: this.machinesLeft };
  }

  async verifyAttestation(_account: ComputeMachineAccount, machineId: string): Promise<boolean> {
    return this.attests && this.machines.get(machineId)?.state === "running";
  }

  /** A machine someone else made in the same account (another install, or a person), with whatever tags. */
  addForeign(machineId: string, tags: Record<string, string>): void {
    this.machines.set(machineId, { machineId, state: "running", tags, operationId: null, joinToken: null });
  }

  private must(machineId: string): Machine {
    const machine = this.machines.get(machineId);
    if (machine === undefined) throw new Error(`no machine ${machineId}`);
    return machine;
  }
}
