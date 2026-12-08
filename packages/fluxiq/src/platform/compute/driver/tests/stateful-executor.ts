import { PassThrough, Readable } from "node:stream";
import type { Duplex } from "node:stream";
import { ComputeRefusal } from "../../model/index.ts";
import type { ComputeResources } from "../../model/index.ts";
import type { ComputeExecutorCallName, ComputeExecutorCalls, ComputeExecutorPort, ComputeTransferArgs } from "../../host/index.ts";

type Held = { environmentId: string; epoch: number; state: "stopped" | "running"; profile: Buffer };

/**
 * An executor that keeps environments the way the real one does, in memory: each is held for the
 * epoch it was allocated for, refuses calls for another epoch, and keeps its profile bytes from
 * import to export. Tests read what it holds and every call it was asked.
 */
export class StatefulExecutor implements ComputeExecutorPort {
  readonly held = new Map<string, Held>();
  readonly calls: { call: ComputeExecutorCallName; args: unknown }[] = [];
  readonly imports: { environmentId: string; epoch: number; bytes: Buffer }[] = [];
  readonly exports: { environmentId: string; epoch: number; bytes: Buffer }[] = [];
  configured = false;
  /** Calls that fail with this error from now on, as a broken runner image or a full disk would. */
  readonly failing = new Map<ComputeExecutorCallName, Error>();

  constructor(readonly room: ComputeResources) {}

  async call<N extends ComputeExecutorCallName>(call: N, args: ComputeExecutorCalls[N]["args"]): Promise<ComputeExecutorCalls[N]["result"]> {
    this.calls.push({ call, args });
    const failure = this.failing.get(call);
    if (failure !== undefined) throw failure;
    return this.answer(call, args as Record<string, unknown>) as ComputeExecutorCalls[N]["result"];
  }

  exportProfile(args: ComputeTransferArgs): Readable {
    const held = this.mine(args.environmentId, args.epoch);
    this.exports.push({ environmentId: args.environmentId, epoch: args.epoch, bytes: held.profile });
    return Readable.from([held.profile]);
  }

  async importProfile(args: ComputeTransferArgs, source: Readable): Promise<{ bytes: number }> {
    const held = this.mine(args.environmentId, args.epoch);
    const chunks: Buffer[] = [];
    for await (const chunk of source) chunks.push(chunk as Buffer);
    held.profile = Buffer.concat(chunks);
    this.imports.push({ environmentId: args.environmentId, epoch: args.epoch, bytes: held.profile });
    return { bytes: held.profile.length };
  }

  openViewer(): Duplex {
    return new PassThrough();
  }

  /** What the environment's runner wrote while it ran: the bytes its next export carries. */
  write(environmentId: string, text: string): void {
    const held = this.held.get(environmentId);
    if (held === undefined) throw new Error(`nothing held for ${environmentId}`);
    held.profile = Buffer.from(text, "utf8");
  }

  running(): string[] {
    return [...this.held.values()].filter((held) => held.state === "running").map((held) => held.environmentId).sort();
  }

  private answer(call: ComputeExecutorCallName, args: Record<string, unknown>): unknown {
    const environmentId = args["environmentId"] as string;
    const epoch = args["epoch"] as number | null;
    switch (call) {
      case "host.configure":
        this.configured = true;
        return { ok: true };
      case "environment.allocate": {
        if (!this.configured) throw new ComputeRefusal("not-allowed", "This host has not been configured yet.");
        const existing = this.held.get(environmentId);
        if (existing !== undefined && existing.epoch !== epoch) throw new ComputeRefusal("not-allowed", `Environment ${environmentId} is held here for another start; release it first.`);
        if (existing === undefined) this.held.set(environmentId, { environmentId, epoch: epoch as number, state: "stopped", profile: Buffer.alloc(0) });
        return { ok: true };
      }
      case "environment.start":
        if (typeof args["ticket"] !== "string" || args["ticket"] === "") throw new Error("started without a ticket");
        this.mine(environmentId, epoch as number).state = "running";
        return { ok: true };
      case "environment.stop":
        this.mine(environmentId, epoch as number).state = "stopped";
        return { ok: true };
      case "environment.release": {
        const existing = this.held.get(environmentId);
        if (existing !== undefined && (epoch === null || existing.epoch === epoch)) this.held.delete(environmentId);
        return { ok: true };
      }
      case "environment.inspect": {
        const existing = this.held.get(environmentId);
        return { report: existing === undefined ? null : { environmentId, epoch: existing.epoch, observation: existing.state } };
      }
      case "host.inventory":
        return { environments: [...this.held.values()].map((held) => ({ environmentId: held.environmentId, epoch: held.epoch, observation: held.state })) };
      case "host.capacity":
        return { reported: this.room, inUse: { memoryBytes: 0, cpus: 0, diskBytes: 0 } };
      case "host.revoked":
        this.held.clear();
        return { ok: true };
      case "agent.update":
        return { ok: true };
      default:
        throw new Error(`unknown call ${String(call)}`);
    }
  }

  private mine(environmentId: string, epoch: number): Held {
    const held = this.held.get(environmentId);
    if (held === undefined || held.epoch !== epoch) throw new ComputeRefusal("not-allowed", `Environment ${environmentId} is not held here at epoch ${epoch}.`);
    return held;
  }
}
