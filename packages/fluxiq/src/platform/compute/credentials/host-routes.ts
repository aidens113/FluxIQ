import { ComputeRefusal } from "../model/index.ts";
import type { ComputeRefusalCode } from "../model/index.ts";
import { computeFrameFields as f } from "../protocol/index.ts";
import type { ComputeSignedImage } from "../protocol/index.ts";
import { enrolComputeHost } from "./enrol-host.ts";
import { computeEnrolmentTokens } from "./enrolment-tokens.ts";
import { issueComputeHostCredential } from "./issue-credential.ts";
import { COMPUTE_REFUSAL_TEXT } from "./refusal-text.ts";
import { computeSecretDigest } from "./secret-digest.ts";
import type { ComputeCredentialDeps } from "./types.ts";

/** One answer of a host-facing compute route: a status and a JSON body with no secret but the one it issues. */
export type ComputeRouteAnswer = { status: number; body: unknown };

export type ComputeHostRouteDeps = ComputeCredentialDeps & {
  /** The agent image of this release by digest, with the release key's signature (H1); null until the release names one. */
  agentImage: ComputeSignedImage | null;
};

const STATUS: Readonly<Record<ComputeRefusalCode, number>> = {
  "invalid-request": 400,
  "not-found": 404,
  "token-invalid": 403,
  "proof-invalid": 401,
  "host-revoked": 403,
  "host-suspect": 403,
  "credential-invalid": 401,
  "protocol-mismatch": 409,
  "operation-reused": 409,
  "pool-in-use": 409,
  "pool-from-file": 409,
  "account-in-use": 409,
  "no-room-reserved": 409,
  "host-offline": 409,
  "image-not-signed": 409,
  "not-allowed": 403
};

async function answer(work: () => Promise<unknown>): Promise<ComputeRouteAnswer> {
  try {
    return { status: 200, body: await work() };
  } catch (error) {
    if (!(error instanceof ComputeRefusal)) throw error;
    return { status: STATUS[error.code], body: { code: error.code, error: error.message } };
  }
}

/**
 * The four host-facing routes (design section 4), without HTTP: the panel's route files read the
 * request, call one of these and write the answer. Only `GET agent-image` reads a token, as a
 * bearer that spends nothing; only `POST enrol` spends one. A non-refusal error propagates for the
 * route to log and answer 503.
 */
export const computeHostRoutes = Object.freeze({
  /** `GET /compute/challenge`: a stateless challenge and this install's id. */
  challenge(deps: ComputeHostRouteDeps): Promise<ComputeRouteAnswer> {
    return answer(async () => ({ ...deps.challenges.issue(), installId: deps.installId }));
  },
  /** `GET /compute/agent-image` with `Authorization: Bearer <token>`: which agent image to run; the token is checked, not spent. */
  agentImage(deps: ComputeHostRouteDeps, authorization: string | null): Promise<ComputeRouteAnswer> {
    return answer(async () => {
      const token = /^Bearer (\S+)$/u.exec(authorization ?? "")?.[1];
      if (token === undefined || !computeEnrolmentTokens.looksLike(token)) throw new ComputeRefusal("token-invalid", COMPUTE_REFUSAL_TEXT.token);
      const digest = computeSecretDigest(token);
      const nowMs = deps.now();
      const live = (await deps.registry.listTokens({})).some((stored) => stored.digest === digest && stored.revokedAtMs === null && stored.expiresAtMs > nowMs && stored.usesLeft > 0);
      if (!live) throw new ComputeRefusal("token-invalid", COMPUTE_REFUSAL_TEXT.token);
      if (deps.agentImage === null) throw new ComputeRefusal("not-found", "This server's release names no compute host image yet.");
      return { image: deps.agentImage, installId: deps.installId, imageRepository: deps.imageRepository };
    });
  },
  /** `POST /compute/enrol`. */
  enrol(deps: ComputeHostRouteDeps, body: unknown, joinedFrom: string): Promise<ComputeRouteAnswer> {
    return answer(() => enrolComputeHost(deps, body, joinedFrom));
  },
  /** `POST /compute/hosts/<hostId>/credential`. */
  credential(deps: ComputeHostRouteDeps, hostId: string, body: unknown): Promise<ComputeRouteAnswer> {
    return answer(() => {
      const bag = f.record(body, ["nonce", "counter", "signature"], "credential");
      if (!/^[A-Za-z0-9_-]{1,128}$/u.test(hostId)) throw new ComputeRefusal("credential-invalid", COMPUTE_REFUSAL_TEXT.credential);
      return issueComputeHostCredential(deps, { hostId, nonce: f.token(bag, "nonce", "credential"), counter: f.count(bag, "counter", "credential"), signature: f.token(bag, "signature", "credential") });
    });
  }
});
