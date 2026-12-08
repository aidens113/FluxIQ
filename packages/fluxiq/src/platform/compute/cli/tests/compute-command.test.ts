import { PassThrough, Readable } from "node:stream";
import { COMMAND_HELP } from "@fluxiq/sdk/cli";
import { describe, expect, it } from "vitest";
import { computeJoinEnvelope, COMPUTE_USAGE_TEXT, parseComputeJoinArguments, readComputeJoinToken, runComputeCommand } from "../index.ts";
import type { ComputeCommandIo, ComputeTokenInput } from "../index.ts";
import { computeHostRoutes } from "../../credentials/index.ts";
import { joinComputeHost } from "../../host/index.ts";
import { ComputeHostKey } from "../../credentials/index.ts";
import { testImage, testReleaseKey } from "../../tests/compute-test-keys.ts";
import { storeTestToken, TEST_FACTS, testCredentialDeps } from "../../tests/test-credential-deps.ts";

const TOKEN = `fxct1_${"T".repeat(43)}`;
const ORIGIN = "https://app.example.org";

function world(options: { image?: "signed" | "foreign" | "unsigned"; dockerExit?: number; stdin?: ComputeTokenInput } = {}) {
  const release = testReleaseKey();
  const reference = testImage(options.image === "foreign" ? "elsewhere.example.org/fluxiq/compute-host" : "registry.example.org/fluxiq/compute-host");
  const image = options.image === "unsigned" ? { reference, keyId: release.pinned.keyId, signature: ComputeHostKey.generate().sign("fluxiq.compute.image.v1", [reference]) } : release.sign(reference);
  const out: string[] = [];
  const err: string[] = [];
  const requests: unknown[] = [];
  const dockerRuns: { args: string[]; input: string }[] = [];
  const files: Record<string, string> = { "/keys/release.json": JSON.stringify(release.pinned), "/secrets/token": `${TOKEN}\n` };
  const io: ComputeCommandIo = {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    stdin: options.stdin ?? Readable.from([`${TOKEN}\n`]),
    readFile: async (path) => {
      const text = files[path];
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    http: async (input) => {
      requests.push(input);
      return input.bearer === TOKEN ? { status: 200, body: { image, installId: "install-a", imageRepository: "registry.example.org/fluxiq" } } : { status: 403, body: { code: "token-invalid", error: "That join token is not valid." } };
    },
    docker: async (args, input) => {
      dockerRuns.push({ args, input });
      return options.dockerExit ?? 0;
    }
  };
  return { io, out, err, requests, dockerRuns, release, reference };
}

describe("M7 the join token never travels on the command line", () => {
  it("refuses --token <value> with usage, and never echoes it", async () => {
    const { io, err, requests, dockerRuns } = world();
    expect(await runComputeCommand(["join", ORIGIN, "--token", TOKEN], io)).toBe(2);
    expect(err.join("")).toMatch(/never written on the command line/u);
    expect(err.join("")).not.toContain(TOKEN);
    expect(requests).toEqual([]);
    expect(dockerRuns).toEqual([]);
  });

  it("reads --token - from standard input, checks the image's signature and passes the token only on the join container's standard input", async () => {
    const { io, out, err, requests, dockerRuns, reference, release } = world();
    expect(await runComputeCommand(["join", `${ORIGIN}/ignored/path`, "--token", "-", "--release-key", "/keys/release.json"], io)).toBe(0);
    expect(requests).toEqual([{ origin: ORIGIN, authority: null, method: "GET", path: "/api/platform/v1/compute/agent-image", bearer: TOKEN }]);
    expect(dockerRuns).toHaveLength(1);
    const run = dockerRuns[0]!;
    expect(run.args.join(" ")).not.toContain(TOKEN);
    expect(run.args).toContain(reference);
    expect(run.args.slice(-2)).toEqual(["join", ORIGIN]);
    expect(computeJoinEnvelope.decode(run.input)).toEqual({ token: TOKEN, releaseKeys: [release.pinned], authority: null, updates: "automatic" });
    expect([...out, ...err].join("")).not.toContain(TOKEN);
  });

  it("reads --token-file, and refuses an image another repository holds or another key signed (H1)", async () => {
    expect(await runComputeCommand(["join", ORIGIN, "--token-file", "/secrets/token", "--release-key", "/keys/release.json", "--updates", "manual"], world().io)).toBe(0);
    for (const image of ["foreign", "unsigned"] as const) {
      const { io, err, dockerRuns } = world({ image });
      expect(await runComputeCommand(["join", ORIGIN, "--token", "-", "--release-key", "/keys/release.json"], io)).toBe(1);
      expect(err.join("")).toMatch(/not signed|not from the repository/u);
      expect(dockerRuns).toEqual([]);
    }
  });

  it("refuses to run with no trusted release key, a refused token or a failed join container", async () => {
    const none = world();
    expect(await runComputeCommand(["join", ORIGIN, "--token", "-"], none.io)).toBe(1);
    expect(none.err.join("")).toMatch(/trusts no release key/u);
    const refused = world({ stdin: Readable.from(["fxct1_wrong\n"]) });
    expect(await runComputeCommand(["join", ORIGIN, "--token", "-", "--release-key", "/keys/release.json"], refused.io)).toBe(1);
    expect(refused.err.join("")).toMatch(/not valid/u);
    const failed = world({ dockerExit: 3 });
    expect(await runComputeCommand(["join", ORIGIN, "--token", "-", "--release-key", "/keys/release.json"], failed.io)).toBe(1);
    expect(failed.err.join("")).toMatch(/exit code 3/u);
  });

  it("asks at a terminal with echo off, and refuses to prompt where nothing can be typed", async () => {
    const terminal = new PassThrough() as PassThrough & ComputeTokenInput;
    const modes: boolean[] = [];
    terminal.isTTY = true;
    terminal.setRawMode = (mode: boolean) => modes.push(mode);
    const written: string[] = [];
    const typed = readComputeJoinToken({ from: "prompt" }, { stdin: terminal, write: (text) => written.push(text), readFile: async () => "" });
    terminal.write(`${TOKEN}x\u007f\r`);
    expect(await typed).toBe(TOKEN);
    expect(modes).toEqual([true, false]);
    expect(written.join("")).not.toContain(TOKEN);
    await expect(readComputeJoinToken({ from: "prompt" }, { stdin: Readable.from([]), write: () => {}, readFile: async () => "" })).rejects.toThrow(/not a terminal/u);
  });

  it("reads its flags strictly", () => {
    expect(() => parseComputeJoinArguments([])).toThrow(/Name a step/u);
    expect(() => parseComputeJoinArguments(["join"])).toThrow(/server address/u);
    expect(() => parseComputeJoinArguments(["join", "ftp://x"])).toThrow(/https/u);
    expect(() => parseComputeJoinArguments(["join", ORIGIN, "--updates", "sometimes"])).toThrow(/manual or automatic/u);
    expect(() => parseComputeJoinArguments(["join", ORIGIN, "--force"])).toThrow(/Unknown flag/u);
    expect(parseComputeJoinArguments(["join", ORIGIN, "--ca", "/ca.pem", "--release-key", "/a", "--release-key", "/b"])).toEqual({ origin: ORIGIN, token: { from: "prompt" }, caFile: "/ca.pem", releaseKeyFiles: ["/a", "/b"], updates: "automatic" });
  });

  it("is described by the SDK's help in the same words", () => {
    expect(COMMAND_HELP["compute"]).toContain(COMPUTE_USAGE_TEXT);
  });
});

describe("the one-shot join (B1)", () => {
  it("enrols through the real routes with a fresh key and derives its project from the install", async () => {
    const deps = testCredentialDeps();
    const { token } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
    const http = {
      get: () => computeHostRoutes.challenge(deps),
      post: (_path: string, body: unknown) => computeHostRoutes.enrol(deps, body, "203.0.113.9")
    };
    const key = ComputeHostKey.generate();
    const state = await joinComputeHost({ origin: `${deps.origin}/`, token, authority: null, releaseKeys: [], updates: "automatic", key, facts: TEST_FACTS, http });
    expect(state).toMatchObject({ installId: "install-a", origin: deps.origin, counter: 0, imageRepository: "registry.example.org/fluxiq" });
    expect(state.project).toMatch(/^fxc-[0-9a-f]{12}$/u);
    expect((await deps.registry.getHost(state.hostId))?.publicKey).toBe(key.publicKey);
    await expect(joinComputeHost({ origin: deps.origin, token, authority: null, releaseKeys: [], updates: "automatic", key: ComputeHostKey.generate(), facts: TEST_FACTS, http })).rejects.toMatchObject({ code: "token-invalid" });
  });
});
