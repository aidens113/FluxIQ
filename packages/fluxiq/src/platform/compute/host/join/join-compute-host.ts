import { createHash } from "node:crypto";
import type { ComputeHostKey, ComputeReleaseKey } from "../../credentials/index.ts";
import { computeSecretDigest } from "../../credentials/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import type { ComputeHostFacts, ComputeRefusalCode } from "../../model/index.ts";
import { computeFrameFields as f } from "../../protocol/index.ts";
import type { ComputeAgentHttp, ComputeAgentState } from "../agent/index.ts";

export type ComputeJoinInput = {
  origin: string;
  token: string;
  authority: string | null;
  releaseKeys: ComputeReleaseKey[];
  updates: "automatic" | "manual";
  /** A new key, made for this join: a re-join with an existing state volume makes a new key (L1). */
  key: ComputeHostKey;
  facts: ComputeHostFacts;
  http: ComputeAgentHttp;
};

function answer(response: { status: number; body: unknown }): Record<string, unknown> {
  if (response.status >= 200 && response.status < 300) return response.body as Record<string, unknown>;
  const body = response.body as { code?: unknown; error?: unknown } | null;
  throw new ComputeRefusal(typeof body?.code === "string" ? body.code as ComputeRefusalCode : "invalid-request", typeof body?.error === "string" ? body.error : `The server answered ${response.status}.`);
}

/**
 * The one-shot join (design section 4): asks the origin for a fresh challenge, signs the enrolment
 * text with the new key over the install, the origin dialled, the token's digest, the public key and
 * the challenge, and enrols. The token goes only into that one request body. Returns the state the
 * agent keeps; its Docker project is derived from the install, never chosen by Core later (M4).
 */
export async function joinComputeHost(input: ComputeJoinInput): Promise<ComputeAgentState> {
  const origin = new URL(input.origin).origin;
  const challenge = answer(await input.http.get("/api/platform/v1/compute/challenge"));
  const nonce = f.token(f.record(challenge, ["nonce", "expiresAtMs", "installId"], "challenge"), "nonce", "challenge");
  const installId = f.token(challenge, "installId", "challenge");
  const signature = input.key.sign("fluxiq.compute.enrol.v1", [installId, origin, computeSecretDigest(input.token), input.key.publicKey, nonce]);
  const enrolled = f.record(answer(await input.http.post("/api/platform/v1/compute/enrol", { token: input.token, publicKey: input.key.publicKey, facts: input.facts, nonce, signature })), ["hostId", "installId", "imageRepository"], "enrol");
  if (f.text(enrolled, "installId", "enrol") !== installId) throw new ComputeRefusal("proof-invalid", "The server answered for another install.");
  return {
    hostId: f.token(enrolled, "hostId", "enrol"),
    installId,
    origin,
    authority: input.authority,
    counter: 0,
    imageRepository: f.text(enrolled, "imageRepository", "enrol"),
    project: `fxc-${createHash("sha256").update(installId).digest("hex").slice(0, 12)}`,
    releaseKeys: input.releaseKeys,
    updates: input.updates
  };
}
