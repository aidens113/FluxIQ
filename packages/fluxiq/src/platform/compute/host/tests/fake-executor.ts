import { PassThrough, Readable } from "node:stream";
import type { Duplex } from "node:stream";
import type { ComputeExecutorCallName, ComputeExecutorCalls, ComputeExecutorPort, ComputeTransferArgs } from "../executor/index.ts";

type Answers = { [N in ComputeExecutorCallName]?: (args: ComputeExecutorCalls[N]["args"]) => ComputeExecutorCalls[N]["result"] };

const DEFAULTS: Required<Answers> = {
  "host.configure": () => ({ ok: true }),
  "environment.allocate": () => ({ ok: true }),
  "environment.start": () => ({ ok: true }),
  "environment.stop": () => ({ ok: true }),
  "environment.release": () => ({ ok: true }),
  "environment.inspect": () => ({ report: null }),
  "host.revoked": () => ({ ok: true }),
  "agent.update": () => ({ ok: true }),
  "host.inventory": () => ({ environments: [] }),
  "host.capacity": () => ({ reported: { memoryBytes: 1024, cpus: 2, diskBytes: 4096 }, inUse: { memoryBytes: 0, cpus: 0, diskBytes: 0 } })
};

/** An executor that records what the agent asked of it; profiles are fixed bytes, the viewer echoes. */
export class FakeExecutor implements ComputeExecutorPort {
  readonly calls: { call: ComputeExecutorCallName; args: unknown }[] = [];
  readonly imported: Buffer[] = [];
  readonly transfers: { kind: "export" | "import"; args: ComputeTransferArgs }[] = [];
  readonly viewers: Duplex[] = [];

  constructor(private readonly profile: Buffer = Buffer.from("profile-bytes"), private readonly answers: Answers = {}) {}

  async call<N extends ComputeExecutorCallName>(call: N, args: ComputeExecutorCalls[N]["args"]): Promise<ComputeExecutorCalls[N]["result"]> {
    this.calls.push({ call, args });
    const answer = (this.answers[call] ?? DEFAULTS[call]) as (value: ComputeExecutorCalls[N]["args"]) => ComputeExecutorCalls[N]["result"];
    return answer(args);
  }

  exportProfile(args: ComputeTransferArgs): Readable {
    this.transfers.push({ kind: "export", args });
    return Readable.from([this.profile]);
  }

  async importProfile(args: ComputeTransferArgs, source: Readable): Promise<{ bytes: number }> {
    this.transfers.push({ kind: "import", args });
    const chunks: Buffer[] = [];
    for await (const chunk of source) chunks.push(chunk as Buffer);
    const whole = Buffer.concat(chunks);
    this.imported.push(whole);
    return { bytes: whole.length };
  }

  openViewer(): Duplex {
    const echo = new PassThrough();
    this.viewers.push(echo);
    return echo;
  }
}
