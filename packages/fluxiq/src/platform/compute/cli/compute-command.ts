import { verifyComputeSignedImage } from "../credentials/index.ts";
import type { ComputeReleaseKey } from "../credentials/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import { computeFrameFields as f, parseComputeSignedImage } from "../protocol/index.ts";
import { computeHostContainers } from "../host/index.ts";
import { computeJoinEnvelope } from "./join-envelope.ts";
import { ComputeUsageError, parseComputeJoinArguments } from "./parse-join-arguments.ts";
import { readComputeJoinToken, type ComputeTokenInput } from "./read-join-token.ts";
import { COMPUTE_RELEASE_KEYS } from "./release-keys.ts";

/** What the command may touch; the engine passes the process's, tests their own. */
export type ComputeCommandIo = {
  out(text: string): void;
  err(text: string): void;
  stdin: ComputeTokenInput;
  readFile(path: string): Promise<string>;
  http(input: { origin: string; authority: string | null; method: "GET"; path: string; bearer: string }): Promise<{ status: number; body: unknown }>;
  /** Runs `docker` with `input` on its standard input and the command's own output; resolves with its exit code. */
  docker(args: string[], input: string): Promise<number>;
};

export const COMPUTE_USAGE_TEXT = [
  "Usage: fluxiq compute join <server address> [--token - | --token-file <file>] [--ca <file>] [--release-key <file>] [--updates manual]",
  "",
  "Joins this machine to a FluxIQ server as a compute host. It asks for the join token without showing it",
  "(create one in Settings, Compute); --token - reads it from standard input and --token-file from a file,",
  "for automated rollouts. A token is never accepted on the command line.",
  "  --ca           A public root certificate (PEM) your company's server uses, trusted besides the public ones",
  "  --release-key  A release-signing public key ({ keyId, publicKey }) the host trusts for its images",
  "  --updates      manual: agent updates wait for you instead of applying when the server asks",
  "Needs Docker Engine 25 or newer. The host runs two containers, fluxiq-compute-host and fluxiq-compute-executor.",
  "Exit: 0 joined, 1 refused or failed, 2 usage."
].join("\n");

/**
 * `fluxiq compute join`: a launcher. It asks the server which agent image to run (the token as a
 * bearer that spends nothing), checks the image's signature against the release keys pinned here
 * (H1), and runs the one-shot join container with the token on its standard input (M7). Nothing
 * here keeps or prints the token.
 */
export async function runComputeCommand(args: readonly string[], io: ComputeCommandIo): Promise<number> {
  let parsed;
  try {
    parsed = parseComputeJoinArguments(args);
  } catch (error) {
    if (!(error instanceof ComputeUsageError)) throw error;
    io.err(`fluxiq compute: ${error.message}\n\n${COMPUTE_USAGE_TEXT}\n`);
    return 2;
  }
  try {
    const authority = parsed.caFile === null ? null : await io.readFile(parsed.caFile);
    if (authority !== null && !authority.includes("BEGIN CERTIFICATE")) throw new Error(`${parsed.caFile} holds no certificate.`);
    const releaseKeys: ComputeReleaseKey[] = [...COMPUTE_RELEASE_KEYS];
    for (const file of parsed.releaseKeyFiles) releaseKeys.push(computeJoinEnvelope.releaseKey(JSON.parse(await io.readFile(file)), file));
    if (releaseKeys.length === 0) throw new Error("This build trusts no release key yet. Pass --release-key <file> naming the release's public key.");
    const token = await readComputeJoinToken(parsed.token, { stdin: io.stdin, write: io.err, readFile: io.readFile });
    if (token === "") throw new Error("No join token was given.");
    const response = await io.http({ origin: parsed.origin, authority, method: "GET", path: "/api/platform/v1/compute/agent-image", bearer: token });
    const body = response.body as { code?: unknown; error?: unknown } | null;
    if (response.status !== 200) throw new Error(typeof body?.error === "string" ? body.error : `The server answered ${response.status}.`);
    const answer = f.record(response.body, ["image", "installId", "imageRepository"], "agent image");
    const image = parseComputeSignedImage(answer["image"], "agent image");
    verifyComputeSignedImage(image, { repository: f.text(answer, "imageRepository", "agent image"), keys: releaseKeys });
    io.err(`Joining ${parsed.origin} with ${image.reference}.\n`);
    const code = await io.docker(computeHostContainers.join(image.reference, parsed.origin), computeJoinEnvelope.encode({ token, releaseKeys, authority, updates: parsed.updates }));
    if (code !== 0) throw new Error(`The join container stopped with exit code ${code}.`);
    io.out("This machine is now a compute host. It shows in Settings, Compute.\n");
    return 0;
  } catch (error) {
    io.err(`fluxiq compute: ${error instanceof ComputeRefusal || error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
