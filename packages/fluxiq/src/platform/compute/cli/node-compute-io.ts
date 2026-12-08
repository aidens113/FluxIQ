import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { computeHttpJson } from "../channel/index.ts";
import type { ComputeCommandIo } from "./compute-command.ts";

/** The command's real input and output: the process's streams, files, HTTPS under the channel's rules, and the `docker` program. */
export function nodeComputeCommandIo(io: { out(text: string): void; err(text: string): void }): ComputeCommandIo {
  return {
    out: io.out,
    err: io.err,
    stdin: process.stdin,
    readFile: (path) => readFile(path, "utf8"),
    http: (input) => computeHttpJson(input),
    docker: (args, input) => new Promise((resolve) => {
      const child = spawn("docker", args, { stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
      child.on("error", (error: NodeJS.ErrnoException) => {
        io.err(`docker could not be started (${error.code ?? error.message}). Install Docker Engine 25 or newer.\n`);
        resolve(127);
      });
      child.on("close", (code) => resolve(code ?? 1));
      child.stdin.end(input);
    })
  };
}
