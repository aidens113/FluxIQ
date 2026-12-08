import type { CommandRequest, CommandResult, CommandRunner } from "../../../command/index.ts";
import type { FakeDocker } from "../../local-docker/tests/fake-docker.ts";

type Word = { text: string; quoted: boolean };

/** One ssh call as the fake host received it. */
export type FakeSshCall = { args: string[]; line: string; input: CommandRequest["input"]; inputFile: string | undefined };

/**
 * This machine's command runner with a remote Linux host behind `ssh`: plain
 * `docker` goes to the local fake engine, and an `ssh` call's command line is
 * parsed as the host's shell would (single-quoted words, `&&`, `cd`, `env`)
 * and run against the host's fake engine and a small file system (the
 * bundle's tar archive is unpacked into it). Every ssh call is recorded with
 * its arguments and standard input, so a test can check what crossed the wire.
 */
export class FakeSshHost implements CommandRunner {
  readonly ssh: FakeSshCall[] = [];
  /** Files and folders on the host, by absolute path. */
  readonly files = new Set<string>();
  reachable = true;
  private readonly local: FakeDocker;
  private readonly remote: FakeDocker;

  constructor(local: FakeDocker, remote: FakeDocker) {
    this.local = local;
    this.remote = remote;
  }

  async run(command: string, request: CommandRequest): Promise<CommandResult> {
    if (command !== "ssh") return this.local.run(command, request);
    const args = [...request.args];
    const line = args.at(-1) ?? "";
    this.ssh.push({ args, line, input: request.input, inputFile: request.inputFile });
    if (!this.reachable) return { code: 255, stdout: "", stderr: "ssh: connect to host port 22: Connection refused" };
    let cwd: string | undefined;
    let last: CommandResult = { code: 0, stdout: "", stderr: "" };
    for (const segment of segments(words(line))) {
      last = await this.step(segment, request, cwd, (folder) => { cwd = folder; });
      if (last.code !== 0) return last;
    }
    return last;
  }

  private async step(argv: string[], request: CommandRequest, cwd: string | undefined, cd: (folder: string) => void): Promise<CommandResult> {
    const [program = "", ...rest] = argv;
    if (program === "cd") {
      cd(rest[0] ?? "");
      return ok();
    }
    if (program === "env" || program === "docker") {
      const env: Record<string, string> = {};
      let index = program === "env" ? 0 : -1;
      if (program === "env") {
        while (/^[A-Z_][A-Z0-9_]*=/u.test(rest[index] ?? "")) {
          const [name = "", ...value] = (rest[index] ?? "").split("=");
          env[name] = value.join("=");
          index += 1;
        }
        if (rest[index] !== "docker") return fail(`fake host runs only docker, not ${rest[index]}`);
      }
      const dockerArgs = rest.slice(index + 1);
      return this.remote.run("docker", { args: dockerArgs, ...(cwd === undefined ? {} : { cwd }), ...(Object.keys(env).length === 0 ? {} : { env }), ...(request.input === undefined ? {} : { input: request.input }), ...(request.inputFile === undefined ? {} : { inputFile: request.inputFile }) });
    }
    const target = rest.at(-1) ?? "";
    if (program === "rm" && rest[0] === "-rf") {
      for (const file of [...this.files]) if (file === target || file.startsWith(`${target}/`)) this.files.delete(file);
      return ok();
    }
    if (program === "mkdir" && rest[0] === "-p") {
      this.files.add(target);
      return ok();
    }
    if (program === "tar" && rest.join(" ") === `-x -f - -C ${target}`) {
      for (const name of untar(request.input)) this.files.add(`${target}/${name.replace(/\/$/u, "")}`);
      return ok();
    }
    if (program === "test") return this.files.has(target) ? ok() : fail("");
    return fail(`fake host does not know ${program}`);
  }
}

/** The shell's words: single-quoted runs kept whole, `\x` as x, spaces between. */
function words(line: string): Word[] {
  const out: Word[] = [];
  let current = null as Word | null;
  for (let index = 0; index < line.length;) {
    const char = line[index] ?? "";
    if (char === " ") {
      if (current !== null) out.push(current);
      current = null;
      index += 1;
    } else if (char === "'") {
      const end = line.indexOf("'", index + 1);
      if (end === -1) throw new Error(`unclosed quote in ${line}`);
      current = { text: `${current?.text ?? ""}${line.slice(index + 1, end)}`, quoted: true };
      index = end + 1;
    } else if (char === "\\") {
      current = { text: `${current?.text ?? ""}${line[index + 1] ?? ""}`, quoted: true };
      index += 2;
    } else {
      // Anything the shell would read as more than a word, outside quotes, is a test failure (`&&` aside).
      if (/[;|$`<>()*?"]/u.test(char) || (char === "&" && line[index + 1] !== "&" && line[index - 1] !== "&")) throw new Error(`unquoted ${char} in ${line}`);
      current = { text: `${current?.text ?? ""}${char}`, quoted: current?.quoted ?? false };
      index += 1;
    }
  }
  if (current !== null) out.push(current);
  return out;
}

function segments(all: Word[]): string[][] {
  const out: string[][] = [[]];
  for (const word of all) {
    if (!word.quoted && word.text === "&&") out.push([]);
    else out.at(-1)?.push(word.text);
  }
  return out;
}

/** The entry names of a ustar archive. */
function untar(input: CommandRequest["input"]): string[] {
  const archive = Buffer.from(input ?? "");
  const names: string[] = [];
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    names.push(header.subarray(0, 100).toString("utf8").replace(/\0.*$/su, ""));
    const size = Number.parseInt(header.subarray(124, 135).toString("ascii"), 8);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return names;
}

function ok(): CommandResult {
  return { code: 0, stdout: "", stderr: "" };
}

function fail(stderr: string): CommandResult {
  return { code: 1, stdout: "", stderr };
}
