import type { Duplex } from "node:stream";
import type { EnvironmentDriver, EnvironmentDriverObservation, EnvironmentDriverSpec, EnvironmentEnrolmentTickets } from "fluxiq/platform";
import { computeRuntime } from "./runtime";

/**
 * The hosted controller's `compute` driver: every call goes to this process's compute composition,
 * which it starts on first use when the web runtime has not started it yet. The controller is built
 * synchronously from configuration, so the composition is reached on each call instead.
 */
export function computeEnvironmentDriver(): EnvironmentDriver & { openViewerStream(environmentId: string, signal: AbortSignal): Promise<Duplex | undefined> } {
  const driver = async () => (await computeRuntime.composition()).driver;
  return {
    kind: "compute",
    inspect: async (spec: EnvironmentDriverSpec): Promise<EnvironmentDriverObservation> => (await driver()).inspect(spec),
    allocate: async (spec: EnvironmentDriverSpec) => (await driver()).allocate(spec),
    start: async (spec: EnvironmentDriverSpec, enrolment?: EnvironmentEnrolmentTickets) => (await driver()).start(spec, enrolment),
    stop: async (spec: EnvironmentDriverSpec) => (await driver()).stop(spec),
    release: async (spec: EnvironmentDriverSpec) => (await driver()).release(spec),
    openViewerStream: async (environmentId: string, signal: AbortSignal) => (await driver()).openViewerStream(environmentId, signal)
  };
}
