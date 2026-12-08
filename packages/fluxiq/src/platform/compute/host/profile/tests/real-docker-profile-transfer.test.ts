// @fluxiq-test-group real-sql
// Against a real Docker engine (B9, and the start-time numbers of design section 6). Runs only with
// FLUXIQ_DOCKER_TESTS=1, since it needs Docker and the test image (FLUXIQ_DOCKER_TEST_IMAGE, a Debian-based
// image with GNU tar, find and sha256sum; `node:22-trixie-slim` by default). Every resource it creates
// carries `com.fluxiq.cloud.project=fleet` and this run's own label, and only those are removed after.
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AesGcmSecretKeyHostProtection } from "../../../../custody/index.ts";
import { nodeDockerCommandRunner, type DockerCommandRunner } from "../../../../environments/index.ts";
import { ComputeRefusal } from "../../../model/index.ts";
import { createComputeProfiles, type EncryptedComputeProfiles } from "../../../profiles/index.ts";
import { DockerProfileTransfer, nodeDockerStreamRunner } from "../index.ts";
import { tarArchive, type TarEntry } from "./tar-archive.ts";

const ENABLED = process.env.FLUXIQ_DOCKER_TESTS === "1";
const IMAGE = process.env.FLUXIQ_DOCKER_TEST_IMAGE ?? "node:22-trixie-slim";
const RUN = `fleet-profile-${randomBytes(4).toString("hex")}`;
const LABELS = ["--label", "com.fluxiq.cloud.project=fleet", "--label", `com.fluxiq.cloud.environment=${RUN}`];
// The engine on a busy machine answers slowly; these bound a hung engine, not a slow one.
const DOCKER_TEST_MS = 45 * 60_000;

/** A realistic large application profile: caches the image leaves out, databases, stores and many small files. */
const FIXTURE = [
  "set -e",
  "cd /profile",
  "mkdir -p cache state/db state/store state/settings",
  "i=0; while [ $i -lt 200 ]; do head -c 102400 /dev/urandom > cache/blob-$i; i=$((i+1)); done",
  "i=0; while [ $i -lt 24 ]; do head -c 786432 /dev/urandom | base64 > state/db/table-$i.db; i=$((i+1)); done",
  "i=0; while [ $i -lt 12 ]; do head -c 1048576 /dev/urandom > state/store/blob-$i.ldb; i=$((i+1)); done",
  "i=0; while [ $i -lt 1500 ]; do printf '{\"id\":%d,\"name\":\"item %d\",\"enabled\":true,\"values\":[1,2,3,4,5,6,7,8]}\\n' $i $i > state/settings/item-$i.json; i=$((i+1)); done",
  "ln -s state/settings/item-1.json link-inside",
  "ln -s /tmp/run/socket abs-link",
  "chown -hR 1000:1000 /profile/cache /profile/state /profile/link-inside /profile/abs-link"
].join("\n");

/** Every entry but the left-out cache: type, path, owner, mode and link target, then every file's digest. */
const MANIFEST = [
  "cd /profile",
  "find . -mindepth 1 -path ./cache -prune -o -mindepth 1 -printf '%y %p %U:%G %m %l\\n' | LC_ALL=C sort",
  "find . -mindepth 1 -path ./cache -prune -o -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum"
].join("\n");

let configDir = "";
let dataRoot = "";
let docker: DockerCommandRunner;
let transfer: DockerProfileTransfer;
let profiles: EncryptedComputeProfiles;

async function must(args: string[]): Promise<string> {
  const result = await docker.run(args);
  if (result.code !== 0) throw new Error(`docker ${args.slice(0, 2).join(" ")} failed (exit ${result.code}): ${result.stderr.trim()}`);
  return result.stdout;
}

/** A created, never started, environment container with its own profile volume. */
async function environment(name: string): Promise<string> {
  const container = `${RUN}-${name}`;
  await must(["volume", "create", ...LABELS, `${container}-profile`]);
  await must(["create", "--name", container, ...LABELS, "--network", "none", "--mount", `type=volume,source=${container}-profile,target=/profile`, IMAGE, "true"]);
  return container;
}

/** Runs a shell script in a throwaway container over the environment's volumes. */
function inVolume(container: string, script: string): Promise<string> {
  return must(["run", "--rm", ...LABELS, "--network", "none", "--volumes-from", container, "--entrypoint", "sh", IMAGE, "-c", script]);
}

function counter(): { stream: Transform; bytes: () => number } {
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.byteLength;
      callback(null, chunk);
    }
  });
  return { stream, bytes: () => bytes };
}

describe.skipIf(!ENABLED)("DockerProfileTransfer with a real Docker engine", () => {
  beforeAll(async () => {
    configDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-fleet-docker-"));
    dataRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-fleet-profiles-"));
    docker = nodeDockerCommandRunner({ configDir });
    transfer = new DockerProfileTransfer({ docker: nodeDockerStreamRunner({ configDir }) });
    const ring = randomBytes(32);
    profiles = createComputeProfiles({ dataRoot, storeId: "fleet-docker-test", hostProtection: new AesGcmSecretKeyHostProtection(() => ({ keyId: "ring-1", key: ring })) });
  }, DOCKER_TEST_MS);

  afterAll(async () => {
    await profiles?.close();
    if (docker) {
      const containers = (await must(["ps", "-aq", "--filter", `label=com.fluxiq.cloud.environment=${RUN}`])).split(/\s+/u).filter(Boolean);
      if (containers.length > 0) await must(["rm", "-f", ...containers]);
      const volumes = (await must(["volume", "ls", "-q", "--filter", `label=com.fluxiq.cloud.environment=${RUN}`])).split(/\s+/u).filter(Boolean);
      if (volumes.length > 0) await must(["volume", "rm", "-f", ...volumes]);
    }
    await rm(configDir, { recursive: true, force: true });
    await rm(dataRoot, { recursive: true, force: true });
  }, DOCKER_TEST_MS);

  it("moves a profile from one stopped container into another through Core's encryption, leaving out the image's paths", async () => {
    const source = await environment("src");
    await inVolume(source, FIXTURE);
    const expected = await inVolume(source, MANIFEST);
    expect(expected).toContain("l ./abs-link 1000:1000 777 /tmp/run/socket");

    // Everything, for the size the leave-out saves.
    const fullGzip = counter();
    await pipeline(transfer.export({ container: source, exclude: [], maxBytes: 1024 ** 3 }), fullGzip.stream, new PassThrough().resume());

    // Larger than its disk limit: refused, never cut short.
    await expect(pipeline(transfer.export({ container: source, exclude: [], maxBytes: 1024 * 1024 }), new PassThrough().resume())).rejects.toBeInstanceOf(ComputeRefusal);

    const saveStarted = performance.now();
    const pointer = await profiles.save({ workspaceId: "ws-fleet", environmentId: "env-src", epoch: 1, baseGeneration: 0, source: transfer.export({ container: source, exclude: ["cache"], maxBytes: 1024 ** 3 }), maxBytes: 1024 ** 3 });
    const saveMs = performance.now() - saveStarted;

    const target = await environment("dst");
    const restoreStarted = performance.now();
    const restored = await profiles.restore({ workspaceId: "ws-fleet", environmentId: "env-src", signal: new AbortController().signal });
    const gzipped = counter();
    pipeline(restored!.source, gzipped.stream).catch((error: Error) => gzipped.stream.destroy(error));
    const imported = await transfer.import({ container: target, source: gzipped.stream, maxBytes: 1024 ** 3 });
    const restoreMs = performance.now() - restoreStarted;

    expect(await inVolume(target, MANIFEST)).toBe(expected);
    expect((await inVolume(target, "ls -A /profile")).split(/\s+/u)).not.toContain("cache");
    expect((await must(["inspect", "--format", "{{.State.Status}}", target])).trim()).toBe("created");
    console.info(`[fleet-profile-measurement] ${JSON.stringify({
      fixture: "200 x 100 KiB left-out cache, 24 x 1 MiB base64 tables, 12 x 1 MiB random stores, 1500 small settings files, 2 symlinks",
      fullExportGzipBytes: fullGzip.bytes(),
      keptTarBytes: imported.bytes,
      keptGzipBytes: gzipped.bytes(),
      archiveBytes: pointer.bytes,
      exportAndSaveMs: Math.round(saveMs),
      restoreAndImportMs: Math.round(restoreMs)
    })}`);
  }, DOCKER_TEST_MS);

  it("never writes outside the profile folder for an archive with ../ names, absolute names and outward symlinks (B9)", async () => {
    const target = await environment("b9");
    // One archive per attack: Docker stops an archive at its first refused entry, which would hide the rest.
    const attacks: Record<string, TarEntry[]> = {
      dotdot: [{ name: "./kept-before", type: "file", data: Buffer.from("kept") }, { name: "../outside-dotdot-marker", type: "file", data: Buffer.from("x") }],
      absolute: [{ name: "/absolute-marker", type: "file", data: Buffer.from("x") }],
      relativeLink: [{ name: "./escape", type: "symlink", target: "../../../../" }, { name: "./escape/escaped-marker", type: "file", data: Buffer.from("x") }],
      rootLink: [{ name: "./root-link", type: "symlink", target: "/" }, { name: "./root-link/root-escaped-marker", type: "file", data: Buffer.from("x") }],
      etcLink: [{ name: "./etc-link", type: "symlink", target: "/etc" }, { name: "./etc-link/etc-escaped-marker", type: "file", data: Buffer.from("x") }]
    };
    const outcome: Record<string, string> = {};
    for (const [name, entries] of Object.entries(attacks)) {
      outcome[name] = await transfer.import({ container: target, source: Readable.from([gzipSync(tarArchive(entries))]), maxBytes: 1024 * 1024 }).then(
        (result) => `imported ${result.bytes} bytes`,
        (error: Error) => `refused: ${error.message}`
      );
    }
    // Whatever Docker decided, the container's own filesystem outside the volume is unchanged.
    const changed = await must(["diff", target]);
    const volume = await inVolume(target, "cd /profile && find . -mindepth 1 -printf '%y %p %l\\n' | LC_ALL=C sort");
    console.info(`[fleet-profile-b9] ${JSON.stringify({ outcome, changedOutsideVolume: changed.trim(), volume: volume.trim() })}`);
    expect(changed).not.toMatch(/marker/u);
    // A refused entry fails the import, so the executor never starts that container.
    expect(outcome.dotdot).toMatch(/^refused: .*invalid entry name/u);
    // Links Docker accepted resolve inside the volume: what was written through them stayed there.
    expect(volume).not.toMatch(/outside-dotdot-marker/u);
  }, DOCKER_TEST_MS);
});
