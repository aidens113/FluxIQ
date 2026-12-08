import type { Readable } from "node:stream";

/** Standard input as the join command reads it: a stream, and a terminal's raw mode when it is one. */
export type ComputeTokenInput = Readable & { isTTY?: boolean; setRawMode?(mode: boolean): unknown };

async function readAll(input: Readable): Promise<string> {
  let text = "";
  for await (const chunk of input) text += typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8");
  return text;
}

/** Reads one line typed at a terminal without echoing it. */
function prompt(input: ComputeTokenInput, write: (text: string) => void): Promise<string> {
  if (input.isTTY !== true || input.setRawMode === undefined) {
    return Promise.reject(new Error("Standard input is not a terminal, so the token cannot be typed. Use --token - to read it from standard input, or --token-file <file>."));
  }
  write("Join token (it will not be shown): ");
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve, reject) => {
    let typed = "";
    const done = (action: () => void): void => {
      input.off("data", onData);
      input.setRawMode?.(false);
      input.pause();
      write("\n");
      action();
    };
    const onData = (chunk: Buffer | string): void => {
      for (const character of chunk.toString()) {
        if (character === "\r" || character === "\n") return done(() => resolve(typed));
        if (character === "\u0003") return done(() => reject(new Error("Stopped.")));
        if (character === "\u007f" || character === "\b") typed = typed.slice(0, -1);
        else typed += character;
      }
    };
    input.on("data", onData);
  });
}

/** The join token from the prompt (echo off), standard input or a file; never from argv (M7). */
export async function readComputeJoinToken(source: { from: "prompt" } | { from: "stdin" } | { from: "file"; path: string }, io: { stdin: ComputeTokenInput; write(text: string): void; readFile(path: string): Promise<string> }): Promise<string> {
  const raw = source.from === "prompt" ? await prompt(io.stdin, io.write) : source.from === "stdin" ? await readAll(io.stdin) : await io.readFile(source.path);
  return raw.trim();
}
