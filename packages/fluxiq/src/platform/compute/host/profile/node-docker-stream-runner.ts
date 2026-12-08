import { spawn } from "node:child_process";
import { PassThrough, type Readable } from "node:stream";
import type { DockerCommandResult } from "../../../environments/index.ts";
import type { DockerStreamRun, DockerStreamRunner } from "./types.ts";

/**
 * The real streaming runner: spawns `docker` directly (no shell, so no argument is reinterpreted) with its
 * own configuration folder, as `nodeDockerCommandRunner` does. Standard output is handed over as a stream.
 * The program is ended when its reader goes away before it finished, and when its input fails or is
 * destroyed before its end, so a half-written input is never taken for a whole one.
 */
export function nodeDockerStreamRunner(options: { binary?: string; configDir?: string } = {}): DockerStreamRunner {
  const binary = options.binary ?? "docker";
  const env = { ...process.env, DOCKER_CONFIG: options.configDir ?? "/tmp/fluxiq-docker-config", DOCKER_CLI_HINTS: "false" };
  return {
    stream(args: readonly string[], stdin?: Readable): DockerStreamRun {
      const stdout = new PassThrough();
      const child = spawn(binary, [...args], { env, stdio: [stdin ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true });
      let exited = false;
      let stderr = "";
      const end = (): void => {
        if (!exited) child.kill();
      };
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.stdout?.pipe(stdout);
      stdout.once("close", () => {
        if (!child.stdout?.readableEnded) end();
      });
      if (stdin && child.stdin) {
        let inputEnded = false;
        stdin.once("end", () => {
          inputEnded = true;
        });
        stdin.once("error", end);
        stdin.once("close", () => {
          if (!inputEnded) end();
        });
        // EPIPE when the program stops reading early; its exit code says why.
        child.stdin.on("error", end);
        stdin.pipe(child.stdin);
      }
      const done = new Promise<DockerCommandResult>((resolve) => {
        child.once("error", (error: NodeJS.ErrnoException) => {
          exited = true;
          stdout.end();
          resolve({ code: 127, stdout: "", stderr: `${binary} could not be started (${error.code ?? error.message}).` });
        });
        child.once("close", (code, signal) => {
          exited = true;
          resolve({ code: code ?? (signal ? 128 : 1), stdout: "", stderr });
        });
      });
      return { stdout, done };
    }
  };
}
