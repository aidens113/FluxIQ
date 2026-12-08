import type { ComputeHostRegistry } from "../model/index.ts";
import type { ComputeChallenges } from "./challenges.ts";

/** A release-signing public key pinned on a host at join (H1). Public, never a secret. */
export type ComputeReleaseKey = { keyId: string; publicKey: string };

/** What enrolment and credentials need: the store port, the challenges and this install's identity. */
export type ComputeCredentialDeps = {
  registry: ComputeHostRegistry;
  challenges: ComputeChallenges;
  /** This install's id and the public origin hosts dial; both are in every signed text (L1). */
  installId: string;
  origin: string;
  /** The repository runner and agent images come from; a host pins it at join. */
  imageRepository: string;
  /** `compute.hostCredentialMinutes`, 15 by default. */
  credentialMinutes: number;
  now(): number;
  newHostId(): string;
};
