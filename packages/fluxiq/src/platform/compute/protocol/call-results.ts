import { computeFrameFields as f } from "./frame-fields.ts";
import { parseComputeEnvironmentReport } from "./environment-report.ts";
import type { ComputeCoreCallName, ComputeCoreCalls, ComputeHostCallName, ComputeHostCalls } from "./types.ts";

type HostResults = { [N in ComputeHostCallName]: (value: unknown, where: string) => ComputeHostCalls[N]["result"] };
type CoreResults = { [N in ComputeCoreCallName]: (value: unknown, where: string) => ComputeCoreCalls[N]["result"] };

function done(value: unknown, where: string): { ok: true } {
  return { ok: f.exactly(f.record(value, ["ok"], where), "ok", where, true) };
}

const HOST: HostResults = {
  "host.configure": done,
  "environment.allocate": done,
  "environment.start": done,
  "environment.stop": done,
  "environment.release": done,
  "environment.inspect": (value, where) => {
    const bag = f.record(value, ["report"], where);
    const report = f.present(bag, "report", where);
    return { report: report === null ? null : parseComputeEnvironmentReport(report, `${where}.report`) };
  },
  "profile.export": (value, where) => {
    const bag = f.record(value, ["bytes", "sha256"], where);
    return { bytes: f.count(bag, "bytes", where), sha256: f.sha256(bag, "sha256", where) };
  },
  "profile.import": (value, where) => ({ bytes: f.count(f.record(value, ["bytes"], where), "bytes", where) }),
  "viewer.open": done,
  "host.drain": done,
  "host.revoked": done,
  "agent.update": done
};

const CORE: CoreResults = {
  "enrolment.ticket": (value, where) => ({ ticket: f.text(f.record(value, ["ticket"], where), "ticket", where) }),
  "credential.renew": (value, where) => {
    const bag = f.record(value, ["credential", "expiresAtMs", "counter"], where);
    return { credential: f.token(bag, "credential", where), expiresAtMs: f.count(bag, "expiresAtMs", where), counter: f.count(bag, "counter", where) };
  }
};

/**
 * Reads call results from the other side, which neither side trusts: what a host answers Core, and
 * what Core answers a host. Anything but the exact shape is refused.
 */
export const computeCallResults = Object.freeze({
  host<N extends ComputeHostCallName>(call: N, value: unknown): ComputeHostCalls[N]["result"] {
    return HOST[call](value, `${call} result`) as ComputeHostCalls[N]["result"];
  },
  core<N extends ComputeCoreCallName>(call: N, value: unknown): ComputeCoreCalls[N]["result"] {
    return CORE[call](value, `${call} result`) as ComputeCoreCalls[N]["result"];
  }
});
