import { describe, expect, it } from "vitest";
import { shellCommand } from "../shell-command.ts";
import { shellQuote } from "../shell-quote.ts";
import { sshArguments } from "../ssh-arguments.ts";
import { tarArchive } from "../tar-archive.ts";

// What the remote driver writes for the host's shell, the system ssh and the
// host's tar: each word stays one word, host keys are checked strictly, and
// the archive is one tar reads.

const REMOTE = { host: "deploy.example.test", port: 22, user: "fluxiq", identityFile: "C:/keys/id_ed25519", knownHostsFile: "C:/keys/known_hosts", dir: "/srv/fluxiq" };

describe("shellQuote and shellCommand", () => {
  it("keeps every word one word, a quote inside included", () => {
    expect(shellQuote("it's $HOME; rm -rf /")).toBe(`'it'\\''s $HOME; rm -rf /'`);
    expect(shellCommand(["docker", "compose", "up"])).toBe("'docker' 'compose' 'up'");
  });

  it("writes cd and variables as words of their own, and refuses a variable name the shell could misread", () => {
    expect(shellCommand(["docker", "ps"], { cwd: "/srv/fluxiq/deploy", env: { FLUXIQ_DOCKER_SOCKET_GROUP: "998" } }))
      .toBe("cd '/srv/fluxiq/deploy' && env FLUXIQ_DOCKER_SOCKET_GROUP='998' 'docker' 'ps'");
    expect(() => shellCommand(["docker"], { env: { "A;B": "x" } })).toThrow("is not an environment variable name");
  });
});

describe("sshArguments", () => {
  it("signs in with the configured key only and checks the host's key strictly against the configured file", () => {
    const args = sshArguments(REMOTE);
    expect(args.slice(0, 7)).toEqual(["-T", "-i", "C:/keys/id_ed25519", "-p", "22", "-l", "fluxiq"]);
    const options = args.filter((_, index) => args[index - 1] === "-o");
    expect(options).toEqual(expect.arrayContaining(["BatchMode=yes", "IdentitiesOnly=yes", "IdentityAgent=none", "StrictHostKeyChecking=yes", "UserKnownHostsFile=\"C:/keys/known_hosts\"", "GlobalKnownHostsFile=\"C:/keys/known_hosts\"", "UpdateHostKeys=no", "ForwardAgent=no", "ForwardX11=no", "ClearAllForwardings=yes"]));
    expect(args.at(-1)).toBe("deploy.example.test");
  });

  it("refuses a key path ssh cannot read as an option", () => {
    expect(() => sshArguments({ ...REMOTE, knownHostsFile: "C:/a\"b/known_hosts" })).toThrow("double quote");
  });
});

describe("tarArchive", () => {
  it("writes ustar headers with the names, sizes and a valid checksum, padded to blocks", () => {
    const archive = Buffer.from(tarArchive([{ path: "compose", content: null }, { path: "compose/compose.env", content: "A=1\n" }], 1_700_000_000));
    expect(archive.length).toBe(512 * 5);
    const header = (offset: number) => archive.subarray(offset, offset + 512);
    expect(header(0).subarray(0, 8).toString()).toBe("compose/");
    expect(header(0).subarray(156, 157).toString()).toBe("5");
    expect(header(512).subarray(0, 19).toString()).toBe("compose/compose.env");
    expect(Number.parseInt(header(512).subarray(124, 135).toString(), 8)).toBe(4);
    expect(header(512).subarray(257, 263).toString()).toBe("ustar\u0000");
    for (const offset of [0, 512]) {
      const block = Buffer.from(header(offset));
      const recorded = Number.parseInt(block.subarray(148, 154).toString(), 8);
      block.write("        ", 148, "ascii");
      expect(block.reduce((sum, byte) => sum + byte, 0)).toBe(recorded);
    }
    expect(archive.subarray(1024, 1028).toString()).toBe("A=1\n");
  });

  it("refuses a path that would land outside the folder it is unpacked in", () => {
    expect(() => tarArchive([{ path: "../etc/passwd", content: "x" }], 0)).toThrow("cannot be written");
    expect(() => tarArchive([{ path: "/etc/passwd", content: "x" }], 0)).toThrow("cannot be written");
  });
});
