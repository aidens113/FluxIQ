import type { EnvironmentDriverObservation } from "../../environments/index.ts";
import type { ComputeHostFacts, ComputeResources } from "../model/index.ts";

/** An image a host may run: a digest reference and the release key's signature over it (H1). */
export type ComputeSignedImage = {
  /** `<repository>@sha256:<64 hex>`; a tag is never accepted. */
  reference: string;
  /** The release key's id, as pinned at join. */
  keyId: string;
  /** base64url Ed25519 over `computeSignedText("fluxiq.compute.image.v1", [reference])`. */
  signature: string;
};

/** How a host's runners reach their tenant's gateway; the same fields as the `docker` driver's reach. */
export type ComputeRunnerReach = {
  publicOrigin: string;
  gatewayUrl: string;
  resolveOriginTo: string | null;
  /** A public root certificate (PEM) the runners trust besides the public ones; never a secret. */
  authority: string | null;
};

/** One environment as a host sees it, from its container's labels and state. */
export type ComputeHostEnvironmentReport = {
  environmentId: string;
  epoch: number;
  observation: EnvironmentDriverObservation;
};

/** Calls Core makes on a host, with their arguments and results. The host refuses every other call. */
export type ComputeHostCalls = {
  /** Network and project are fixed at join and never sent (M4). */
  "host.configure": { args: { runnerImage: ComputeSignedImage; reach: ComputeRunnerReach; stopTimeoutSeconds: number; exclude: string[] }; result: { ok: true } };
  "environment.allocate": { args: { environmentId: string; epoch: number; limits: ComputeResources }; result: { ok: true } };
  /** Starts the container; the runner's ticket is asked for through `enrolment.ticket`. */
  "environment.start": { args: { environmentId: string; epoch: number }; result: { ok: true } };
  "environment.stop": { args: { environmentId: string; epoch: number }; result: { ok: true } };
  /** `epoch: null` releases whatever copy is there (a revoked or fenced placement). */
  "environment.release": { args: { environmentId: string; epoch: number | null }; result: { ok: true } };
  "environment.inspect": { args: { environmentId: string }; result: { report: ComputeHostEnvironmentReport | null } };
  "profile.export": { args: { environmentId: string; epoch: number; streamId: string; maxBytes: number }; result: { bytes: number; sha256: string } };
  "profile.import": { args: { environmentId: string; epoch: number; streamId: string; maxBytes: number }; result: { bytes: number } };
  "viewer.open": { args: { environmentId: string; epoch: number; streamId: string }; result: { ok: true } };
  "host.drain": { args: { draining: boolean }; result: { ok: true } };
  "host.revoked": { args: { reason: string }; result: { ok: true } };
  "agent.update": { args: { image: ComputeSignedImage }; result: { ok: true } };
};

/** Calls a host makes on Core: only these two. */
export type ComputeCoreCalls = {
  /** One runner enrolment ticket for the environment's current epoch; each one revokes the one before. */
  "enrolment.ticket": { args: { environmentId: string; epoch: number }; result: { ticket: string } };
  /** Signed over a nonce from the latest `challenge`; returns the next credential and counter. */
  "credential.renew": { args: { nonce: string; counter: number; signature: string }; result: { credential: string; expiresAtMs: number; counter: number } };
};

/** Events a host sends; Core trusts none of them beyond that host's own placements (B4). */
export type ComputeHostEvents = {
  inventory: { full: boolean; environments: ComputeHostEnvironmentReport[] };
  capacity: { reported: ComputeResources; inUse: ComputeResources };
  health: { ok: boolean; detail: string };
};

export type ComputeHostCallName = keyof ComputeHostCalls;
export type ComputeCoreCallName = keyof ComputeCoreCalls;
export type ComputeHostEventName = keyof ComputeHostEvents;

export type ComputeCallError = { code: string; message: string };

/**
 * Every control frame (JSON text, at most `COMPUTE_MAX_CONTROL_FRAME_BYTES`). `challenge` is Core's
 * first frame on a control or data connection; `hello` and `stream` answer it. `welcome` admits a
 * control connection in full or update-only mode, and on a data connection (always `full`) says the
 * stream is claimed, so the host sends no byte before Core is ready to receive it.
 */
export type ComputeFrame =
  | { v: 1; kind: "challenge"; nonce: string; installId: string; origin: string }
  | { v: 1; kind: "hello"; protocol: number; hostId: string; facts: ComputeHostFacts; counter: number; signature: string }
  | { v: 1; kind: "stream"; hostId: string; streamId: string; signature: string }
  | { v: 1; kind: "welcome"; mode: "full" | "update-only" }
  | { v: 1; kind: "call"; id: string; call: ComputeHostCallName | ComputeCoreCallName; args: unknown }
  | { v: 1; kind: "result"; id: string; ok: true; result: unknown }
  | { v: 1; kind: "result"; id: string; ok: false; error: ComputeCallError }
  | { v: 1; kind: "event"; event: ComputeHostEventName; data: unknown }
  | { v: 1; kind: "stream.end"; streamId: string; ok: boolean; bytes: number; sha256: string };

/**
 * What each signature covers: `computeSignedText(purpose, fields)` is the UTF-8 of the canonical JSON
 * array `[purpose, ...fields]`. Every host text carries the install id and the dialled origin (L1).
 * - enrol:      [installId, origin, sha256(token) hex, publicKey, nonce]
 * - credential: [installId, origin, hostId, nonce, counter]
 * - channel:    [installId, origin, hostId, sha256(credential) hex, nonce]
 * - stream:     [installId, origin, hostId, sha256(credential) hex, streamId, nonce]
 * - image:      [reference]
 */
export type ComputeSignaturePurpose =
  | "fluxiq.compute.enrol.v1"
  | "fluxiq.compute.credential.v1"
  | "fluxiq.compute.channel.v1"
  | "fluxiq.compute.stream.v1"
  | "fluxiq.compute.image.v1";
