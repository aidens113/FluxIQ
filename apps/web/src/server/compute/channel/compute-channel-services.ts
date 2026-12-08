import { ComputeChannel, ComputeChallenges } from "fluxiq/platform";
import type { ComputeChannelOptions, ComputeHostRegistry, ComputeHostRouteDeps, ComputeSignedImage } from "fluxiq/platform";

/** What the panel's composition supplies once its compute store exists (driver-manager). */
export type ComputeChannelComposition = {
  registry: ComputeHostRegistry;
  installId: string;
  /** The public origin hosts dial (`settings.publicOrigin`). */
  origin: string;
  imageRepository: string;
  agentImage: ComputeSignedImage | null;
  /** `compute.hostCredentialMinutes`; 15 by default. */
  credentialMinutes?: number;
  placements: ComputeChannelOptions["placements"];
  enrolmentTicket: ComputeChannelOptions["enrolmentTicket"];
  onEvent?: ComputeChannelOptions["onEvent"];
  onHostRevoked?: ComputeChannelOptions["onHostRevoked"];
  newHostId(): string;
};

/** The host-facing routes' dependencies and the channel, built once and shared by the routes and the listener. */
export type ComputeChannelServices = { routes: ComputeHostRouteDeps; channel: ComputeChannel };

const state = globalThis as typeof globalThis & { __fluxiqComputeChannelServices?: ComputeChannelServices };

/**
 * Builds the compute channel's services from the composition and keeps them for this process. The
 * routes and the listener share one `ComputeChallenges`, so a challenge issued by `GET challenge`
 * verifies on the channel too. Kept on `globalThis` because Next.js may load route modules in more
 * than one bundle of the same process.
 */
export function provideComputeChannelServices(composition: ComputeChannelComposition): ComputeChannelServices {
  const routes: ComputeHostRouteDeps = {
    registry: composition.registry,
    challenges: new ComputeChallenges(),
    installId: composition.installId,
    origin: new URL(composition.origin).origin,
    imageRepository: composition.imageRepository,
    agentImage: composition.agentImage,
    credentialMinutes: composition.credentialMinutes ?? 15,
    now: Date.now,
    newHostId: composition.newHostId
  };
  const options: ComputeChannelOptions = {
    credentials: routes,
    placements: composition.placements,
    enrolmentTicket: composition.enrolmentTicket,
    log: (entry) => console.info(`[compute] ${entry.hostId ?? "-"} ${entry.kind}: ${entry.detail}`)
  };
  if (composition.onEvent !== undefined) options.onEvent = composition.onEvent;
  if (composition.onHostRevoked !== undefined) options.onHostRevoked = composition.onHostRevoked;
  const services = { routes, channel: new ComputeChannel(options) };
  state.__fluxiqComputeChannelServices = services;
  return services;
}

/** This process's compute channel services, or null when the server takes no compute hosts. */
export function computeChannelServices(): ComputeChannelServices | null {
  return state.__fluxiqComputeChannelServices ?? null;
}
