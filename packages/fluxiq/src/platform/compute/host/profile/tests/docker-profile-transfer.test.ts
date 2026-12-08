import { randomBytes } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { DockerCommandResult } from "../../../../environments/index.ts";
import { ComputeRefusal } from "../../../model/index.ts";
import { DockerProfileTransfer, parseProfileExcludeLabel, type DockerStreamRun, type DockerStreamRunner } from "../index.ts";

type Answer = { stdout?: Buffer; code?: number; stderr?: string };

/** A scripted `docker`: answers each call in turn and keeps what it was given on standard input. */
function fakeDocker(answers: Answer[]): DockerStreamRunner & { calls: string[][]; received: Buffer[] } {
  const calls: string[][] = [];
  const received: Buffer[] = [];
  return {
    calls,
    received,
    stream(args: readonly string[], stdin?: Readable): DockerStreamRun {
      calls.push([...args]);
      const answer = answers.shift() ?? {};
      const stdout = new PassThrough();
      const done = (async (): Promise<DockerCommandResult> => {
        if (stdin) {
          const chunks: Buffer[] = [];
          for await (const chunk of stdin) chunks.push(Buffer.from(chunk as Buffer));
          received.push(Buffer.concat(chunks));
        }
        stdout.end(answer.stdout ?? Buffer.alloc(0));
        await new Promise((resolve) => setImmediate(resolve));
        return { code: answer.code ?? 0, stdout: "", stderr: answer.stderr ?? "" };
      })();
      return { stdout, done };
    }
  };
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

describe("DockerProfileTransfer", () => {
  it("exports the stopped container's profile folder with docker cp, gzipped", async () => {
    const tar = randomBytes(5000);
    const docker = fakeDocker([{ stdout: tar }]);
    const transfer = new DockerProfileTransfer({ docker });
    const out = await collect(transfer.export({ container: "fleet-env-env-a", exclude: [], maxBytes: 10_000 }));
    expect(gunzipSync(out)).toEqual(tar);
    expect(docker.calls).toEqual([["cp", "fleet-env-env-a:/profile/.", "-"]]);
  });

  it("leaves out the image's paths in a throwaway container, read-only and offline", async () => {
    const image = `sha256:${"a".repeat(64)}`;
    const docker = fakeDocker([
      { stdout: Buffer.from(JSON.stringify({ image, labels: { "com.fluxiq.cloud.project": "fleet" } })) },
      { stdout: Buffer.from("tar bytes") }
    ]);
    const transfer = new DockerProfileTransfer({ docker });
    const out = await collect(transfer.export({ container: "fleet-env-env-a", exclude: ["cache", "./state/tmp/", "/logs"], maxBytes: 10_000 }));
    expect(gunzipSync(out).toString()).toBe("tar bytes");
    const run = docker.calls[1]!;
    expect(run.slice(0, 2)).toEqual(["run", "--rm"]);
    expect(run).toEqual(expect.arrayContaining(["--network", "none", "--volumes-from", "fleet-env-env-a:ro", "--read-only", "--cap-drop", "ALL"]));
    expect(run).toEqual(expect.arrayContaining(["--label", "com.fluxiq.cloud.project=fleet", "--entrypoint", "tar", image]));
    expect(run.slice(run.indexOf(image) + 1)).toEqual(["-C", "/profile", "-cf", "-", "--exclude=./cache", "--exclude=./state/tmp", "--exclude=./logs", "."]);
  });

  it.each([["../etc"], ["cache/../../x"], [""], ["a\nb"], ["."]])("refuses the path to leave out %j", (path) => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([]) });
    expect(() => transfer.export({ container: "c1", exclude: [path], maxBytes: 1 })).toThrow(ComputeRefusal);
  });

  it("anchors a path that starts with a dash, so tar never reads it as an option", async () => {
    const image = `sha256:${"b".repeat(64)}`;
    const docker = fakeDocker([{ stdout: Buffer.from(JSON.stringify({ image, labels: null })) }, { stdout: Buffer.from("x") }]);
    await collect(new DockerProfileTransfer({ docker }).export({ container: "c1", exclude: ["--checkpoint-action=exec=sh"], maxBytes: 10 }));
    expect(docker.calls[1]).toContain("--exclude=./--checkpoint-action=exec=sh");
    // No project label to copy, so none is invented.
    expect(docker.calls[1]!.filter((arg) => arg.startsWith("com.fluxiq.cloud.project="))).toEqual([]);
  });

  it("refuses a container name that could be read as an option or another resource", () => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([]) });
    for (const container of ["-v", "a:b", "a/b", ""]) {
      expect(() => transfer.export({ container, exclude: [], maxBytes: 1 })).toThrow(ComputeRefusal);
    }
  });

  it("fails the export, never cutting it short, when it is larger than the disk limit", async () => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([{ stdout: randomBytes(2000) }]) });
    await expect(collect(transfer.export({ container: "c1", exclude: [], maxBytes: 1999 }))).rejects.toBeInstanceOf(ComputeRefusal);
  });

  it("fails the export when docker fails, even after it printed bytes", async () => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([{ stdout: randomBytes(100), code: 1, stderr: "No such container" }]) });
    await expect(collect(transfer.export({ container: "c1", exclude: [], maxBytes: 1000 }))).rejects.toThrow(/No such container/u);
  });

  it("imports by handing the unpacked archive to docker cp in the created container", async () => {
    const tar = randomBytes(3000);
    const docker = fakeDocker([{}]);
    const transfer = new DockerProfileTransfer({ docker });
    expect(await transfer.import({ container: "fleet-env-env-b", source: Readable.from([gzipSync(tar)]), maxBytes: 3000 })).toEqual({ bytes: 3000 });
    expect(docker.calls).toEqual([["cp", "-", "fleet-env-env-b:/profile"]]);
    expect(docker.received[0]).toEqual(tar);
  });

  it("fails an import whose source is cut off, even when docker accepted what reached it", async () => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([{}]) });
    const source = new Readable({
      read() {
        this.push(gzipSync(randomBytes(3000)).subarray(0, 100));
        this.destroy(new Error("the stream ended without its end message"));
      }
    });
    await expect(transfer.import({ container: "c1", source, maxBytes: 10_000 })).rejects.toThrow(/without its end message/u);
  });

  it("fails an import that unpacks to more than the disk limit", async () => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([{}]) });
    await expect(transfer.import({ container: "c1", source: Readable.from([gzipSync(Buffer.alloc(50_000))]), maxBytes: 10_000 })).rejects.toBeInstanceOf(ComputeRefusal);
  });

  it("fails an import that docker refused", async () => {
    const transfer = new DockerProfileTransfer({ docker: fakeDocker([{ code: 1, stderr: "invalid symlink" }]) });
    await expect(transfer.import({ container: "c1", source: Readable.from([gzipSync(randomBytes(10))]), maxBytes: 10_000 })).rejects.toThrow(/invalid symlink/u);
  });
});

describe("parseProfileExcludeLabel", () => {
  it("reads a JSON list of paths and refuses anything else", () => {
    expect(parseProfileExcludeLabel(undefined)).toEqual([]);
    expect(parseProfileExcludeLabel("")).toEqual([]);
    expect(parseProfileExcludeLabel("[\"cache\",\"state/tmp\"]")).toEqual(["cache", "state/tmp"]);
    expect(() => parseProfileExcludeLabel("cache,state")).toThrow(ComputeRefusal);
    expect(() => parseProfileExcludeLabel("[1]")).toThrow(ComputeRefusal);
  });
});
