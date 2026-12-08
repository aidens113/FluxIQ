import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { DOCKER_ENVIRONMENT_LABELS } from "../../../environments/index.ts";
import type { DockerCommandResult } from "../../../environments/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import { createByteMeter } from "./byte-meter.ts";
import type { DockerStreamRun, DockerStreamRunner, HostProfileExport, HostProfileImport, HostProfileTransfer } from "./types.ts";

const CONTAINER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
const IMAGE_ID = /^sha256:[a-f0-9]{64}$/u;

/**
 * Moves a profile with Docker alone (design section 6, M5). An export reads the stopped container's
 * profile folder with `docker cp`, or, when the image names paths to leave out, with `tar --exclude` in a
 * throwaway container of the same image that mounts the volume read-only and has no network. An import
 * hands the archive to `docker cp` into a created, not started, container, so only Docker's own scoped
 * extraction ever unpacks it, inside that container. This process never reads an entry of the archive:
 * it only compresses, decompresses and counts bytes, against the environment's disk limit. A failed
 * import may already have written part of the archive into the volume (Docker refuses an entry such as
 * `../x` when it reaches it), so the caller removes that container and its volume and never starts it.
 */
export class DockerProfileTransfer implements HostProfileTransfer {
  private readonly profileDir: string;

  /** `profileDir` is where the runner image keeps the profile volume (`runnerCreateArgs`: `/profile`). */
  constructor(private readonly options: { docker: DockerStreamRunner; profileDir?: string }) {
    this.profileDir = options.profileDir ?? "/profile";
    if (!/^\/[A-Za-z0-9_./-]*$/u.test(this.profileDir) || this.profileDir.split("/").includes("..")) throw new TypeError("Invalid profile folder.");
  }

  export(input: HostProfileExport): Readable {
    assertContainer(input.container);
    const exclude = input.exclude.map(excludePattern);
    const output = new PassThrough();
    const run = async (): Promise<void> => {
      const docker = exclude.length === 0
        ? this.options.docker.stream(["cp", `${input.container}:${this.profileDir}/.`, "-"])
        : this.options.docker.stream(await this.excludingRunArgs(input.container, exclude));
      const meter = createByteMeter({ maxBytes: input.maxBytes, beforeEnd: () => succeeded(docker, "export the environment's profile") });
      await pipeline(docker.stdout, meter.stream, createGzip(), output);
    };
    run().catch((error: unknown) => {
      output.destroy(error instanceof Error ? error : new Error(String(error)));
    });
    return output;
  }

  async import(input: HostProfileImport): Promise<{ bytes: number }> {
    assertContainer(input.container);
    const meter = createByteMeter({ maxBytes: input.maxBytes });
    const unpacked = pipeline(input.source, createGunzip(), meter.stream);
    const docker = this.options.docker.stream(["cp", "-", `${input.container}:${this.profileDir}`], meter.stream);
    const imported = succeeded(docker, "import the environment's profile").then(
      // Docker may stop reading at the archive's end marker; what follows it is padding to let through.
      () => {
        meter.stream.resume();
      },
      (error: unknown) => {
        meter.stream.destroy(error instanceof Error ? error : new Error(String(error)));
        throw error;
      }
    );
    // Both must end well: a cut-off input fails here even when Docker accepted what reached it.
    const results = await Promise.allSettled([unpacked, imported]);
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
    }
    return { bytes: meter.bytes() };
  }

  /** `docker run` arguments for a throwaway `tar` over the container's volumes, read-only and offline. */
  private async excludingRunArgs(container: string, exclude: readonly string[]): Promise<string[]> {
    const inspect = this.options.docker.stream(["inspect", "--type", "container", "--format", "{\"image\":{{json .Image}},\"labels\":{{json .Config.Labels}}}", container]);
    const chunks: Buffer[] = [];
    for await (const chunk of inspect.stdout) chunks.push(Buffer.from(chunk as Buffer));
    await succeeded(inspect, "read the environment's image");
    const facts = JSON.parse(Buffer.concat(chunks).toString("utf8").trim()) as { image?: unknown; labels?: Record<string, unknown> | null };
    if (typeof facts.image !== "string" || !IMAGE_ID.test(facts.image)) throw new Error("Docker did not name the environment's image.");
    const image = facts.image;
    // The throwaway carries the environment's project label, so its project's cleanup finds it if it outlives its run.
    const project = facts.labels?.[DOCKER_ENVIRONMENT_LABELS.project];
    const projectLabel = typeof project === "string" && /^[a-z0-9][a-z0-9_.-]*$/u.test(project) ? ["--label", `${DOCKER_ENVIRONMENT_LABELS.project}=${project}`] : [];
    return [
      "run", "--rm",
      ...projectLabel,
      "--label", `${DOCKER_ENVIRONMENT_LABELS.role}=profile-export`,
      "--network", "none",
      "--volumes-from", `${container}:ro`,
      "--read-only",
      "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges:true",
      "--entrypoint", "tar",
      image,
      "-C", this.profileDir, "-cf", "-",
      ...exclude.map((pattern) => `--exclude=${pattern}`),
      "."
    ];
  }
}

function assertContainer(container: string): void {
  if (typeof container !== "string" || !CONTAINER_NAME.test(container)) throw new ComputeRefusal("invalid-request", "That container name is not valid.");
}

/** One path to leave out, relative to the profile folder, as the `./`-anchored pattern `tar` matches. */
function excludePattern(value: string): string {
  if (typeof value !== "string") throw new ComputeRefusal("invalid-request", "A profile path to leave out is not valid.");
  const trimmed = value.replace(/^(?:\.\/|\/)+/u, "").replace(/\/+$/u, "");
  const segments = trimmed.split("/");
  if (!trimmed || /[\0\r\n]/u.test(trimmed) || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new ComputeRefusal("invalid-request", "A profile path to leave out is not valid.");
  }
  return `./${trimmed}`;
}

async function succeeded(run: DockerStreamRun, what: string): Promise<void> {
  const result: DockerCommandResult = await run.done;
  if (result.code !== 0) throw new Error(`Docker could not ${what} (exit ${result.code}): ${result.stderr.trim()}`);
}
