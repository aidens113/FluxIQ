import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import type { CommandRequest, CommandResult, CommandRunner } from "./types.ts";

/**
 * The real runner: spawns the program directly (no shell, so no argument is
 * ever reinterpreted), collects its output, and with `echo` streams it to
 * `progress` as it comes. Standard input is the request's text or bytes, or
 * a file streamed in (`docker load` of an image archive). A program that is
 * not installed answers 127; a file that cannot be read answers 1, naming it.
 */
export function nodeCommandRunner(progress: (text: string) => void): CommandRunner {
  return {
    run(command: string, request: CommandRequest): Promise<CommandResult> {
      return new Promise((resolve) => {
        const piped = request.input !== undefined || request.inputFile !== undefined;
        const child = spawn(command, [...request.args], {
          cwd: request.cwd,
          ...(request.env === undefined ? {} : { env: { ...process.env, ...request.env } }),
          stdio: [piped ? "pipe" : "ignore", "pipe", "pipe"],
          windowsHide: true
        });
        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (result: CommandResult) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };
        child.stdout?.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
          if (request.echo) progress(chunk.toString("utf8"));
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
          if (request.echo) progress(chunk.toString("utf8"));
        });
        child.on("error", (error: NodeJS.ErrnoException) => finish({ code: 127, stdout, stderr: `${command} could not be started (${error.code ?? error.message}). Is it installed and on PATH?` }));
        child.on("close", (code) => finish({ code: code ?? 1, stdout, stderr }));
        // A program that exits before reading all its input closes the pipe; its exit code says why, not the write.
        child.stdin?.on("error", () => undefined);
        if (request.inputFile !== undefined) {
          const file = createReadStream(request.inputFile);
          file.on("error", (error) => {
            child.kill();
            finish({ code: 1, stdout, stderr: `${request.inputFile} could not be read (${error.message}).` });
          });
          if (child.stdin !== null) file.pipe(child.stdin);
        } else if (request.input !== undefined) child.stdin?.end(request.input);
      });
    }
  };
}
