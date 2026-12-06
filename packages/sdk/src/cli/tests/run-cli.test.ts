import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FluxIQ } from "../../node/index.ts";
import { loadPrivateKeyFile } from "../../keys/index.ts";
import { checkedListingsScenario } from "../../tests/fake-engine/checked-listings-scenario.ts";
import { listingsNode } from "../../tests/fake-engine/listings-node.ts";
import { startFakeEngine, type FakeEngine } from "../../tests/fake-engine/start-fake-engine.ts";
import type { CliIo } from "../cli-io.ts";
import { initCommand } from "../init-command.ts";
import { runCli } from "../run-cli.ts";

let root = "";
let project = "";
let engine: FakeEngine | undefined;
let output = "";
let errors = "";
let env: NodeJS.ProcessEnv = {};

function io(): CliIo {
  return { out: (text) => void (output += text), err: (text) => void (errors += text), env, cwd: project };
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "sdk-cli-"));
  project = path.join(root, "project");
  mkdirSync(project);
  output = "";
  errors = "";
  env = { FLUXIQ_CONFIG_DIR: path.join(root, "home"), FLUXIQ_ENDPOINT: "" };
  initCommand(io());
  engine = await startFakeEngine({ scenario: checkedListingsScenario(), requireKey: true });
  engine.trust(loadPrivateKeyFile(path.join(root, "home", "keys", "owner.pem"), "test").publicKeySpki.toString("base64url"));
  env.FLUXIQ_ENDPOINT = engine.url;
  output = "";
});
afterEach(async () => {
  await engine?.close();
  rmSync(root, { recursive: true, force: true });
});

async function runOnce(): Promise<string> {
  const fluxiq = await FluxIQ.connect({ env, cwd: project });
  const run = await fluxiq.run(listingsNode(), { query: "lens hood", country: "UK", count: 3 });
  return run.runId;
}

describe("fluxiq runs / inspect", () => {
  it("lists runs and inspects one, using the key init made", async () => {
    const runId = await runOnce();
    expect(await runCli(["runs"], io())).toBe(0);
    expect(output).toContain(runId);
    expect(output).toContain("market.cheapest-listings");
    output = "";
    expect(await runCli(["inspect", runId, "--events"], io())).toBe(0);
    expect(output).toContain("achieved");
    expect(output).toContain("verdict confirmed by check");
    expect(output).toContain("ended");
  });

  it("prints JSON with --json", async () => {
    await runOnce();
    await runCli(["runs", "--json"], io());
    expect(JSON.parse(output).runs).toHaveLength(1);
  });

  it("prints recorded run settings provenance in inspect and runs --settings", async () => {
    const runId = await runOnce();
    const recorded = engine!.runs.get(runId)!;
    recorded.result = {
      ...recorded.result!,
      settings: {
        budgetUsd: { value: 0.25, setBy: "default" },
        "deadlines.llmCallMs": { value: 30_000, setBy: "server", from: "fluxiq.settings.json" },
        humanness: { value: 40, setBy: "client", via: "startingHumanness" },
        model: { setBy: "default", applied: { value: "claude-haiku-5-5", why: "kept by task" } },
        prompts: { value: { digest: "a".repeat(64) }, setBy: "fluxnode", entries: { "explorer.role.task": { setBy: "fluxnode" } } }
      }
    };

    expect(await runCli(["inspect", runId], io())).toBe(0);
    expect(output).toContain("  settings:\n");
    expect(output).toContain("    budgetUsd: 0.25 (default)\n");
    expect(output).toContain("    deadlines.llmCallMs: 30000 (server: fluxiq.settings.json)\n");
    expect(output).toContain("    humanness: 40 (client; via startingHumanness)\n");
    expect(output).toContain('    model: (derived) (default) -> applied "claude-haiku-5-5" (kept by task)\n');
    expect(output).toContain(`    prompts: {"digest":"${"a".repeat(64)}"} (fluxnode; explorer.role.task: fluxnode)\n`);

    output = "";
    expect(await runCli(["runs"], io())).toBe(0);
    expect(output).not.toContain("  settings:\n");

    output = "";
    expect(await runCli(["runs", "--settings"], io())).toBe(0);
    expect(output).toContain(runId);
    expect(output).toContain("  settings:\n");
    expect(output).toContain("    budgetUsd: 0.25 (default)\n");
    expect(output).toContain("    deadlines.llmCallMs: 30000 (server: fluxiq.settings.json)\n");

    output = "";
    expect(await runCli(["runs", "--settings", "--json"], io())).toBe(0);
    const parsedRuns = JSON.parse(output);
    expect(parsedRuns.runs[0].settings.budgetUsd).toEqual({ value: 0.25, setBy: "default" });
    expect(parsedRuns.runs[0].settings["deadlines.llmCallMs"]).toEqual({ value: 30_000, setBy: "server", from: "fluxiq.settings.json" });

    output = "";
    expect(await runCli(["inspect", runId, "--json"], io())).toBe(0);
    expect(JSON.parse(output).result.settings.humanness).toEqual({ value: 40, setBy: "client", via: "startingHumanness" });
  });

  it("says what is wrong with a command line", async () => {
    expect(await runCli(["inspect"], io())).toBe(2);
    expect(errors).toContain("Name the run");
    errors = "";
    expect(await runCli(["runs", "--bogus"], io())).toBe(2);
    expect(await runCli(["nonsense"], io())).toBe(2);
    expect(errors).toContain('Unknown command "nonsense"');
  });
});

describe("fluxiq pin", () => {
  it("pins the learned Flow and writes the reviewable file into the project", async () => {
    await runOnce();
    expect(await runCli(["pin", "market.cheapest-listings"], io())).toBe(0);
    const file = path.join(project, "fluxiq", "pinned", "market.cheapest-listings.flow.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ format: "fluxiq.fluxnode-flow", pinned: true, name: "market.cheapest-listings" });
    expect(output).toContain("Pinned market.cheapest-listings");
  });

  it("adopts the proposal --proposal names, sending its id with the pin", async () => {
    await runOnce();
    expect(await runCli(["pin", "market.cheapest-listings", "--proposal", "prop_1"], io())).toBe(0);
    const sent = engine?.requests.filter((request) => request.path.endsWith("/export")).at(-1);
    expect(sent?.body).toEqual({ pin: true, proposal: "prop_1" });
  });
});

describe("fluxiq learn", () => {
  it("runs the node a module exports over the sample inputs", async () => {
    const module = path.join(project, "nodes.mjs");
    const node = listingsNode();
    // A real module would `import { defineFluxNode } from "@fluxiq/sdk"`; a global-symbol mark keeps this test free of a build.
    writeFileSync(module, [`const mark = Symbol.for("fluxiq.sdk.fluxnode");`, `export const listings = { [mark]: true, name: ${JSON.stringify(node.name)}, spec: ${JSON.stringify(node.spec)}, check: () => true, inputsSchema: undefined, outputsSchema: undefined };`].join("\n"));
    const samples = path.join(project, "samples.json");
    writeFileSync(samples, JSON.stringify([{ query: "lens hood", country: "UK", count: 3 }]));
    expect(await runCli(["learn", "nodes.mjs", "--samples", "samples.json"], io())).toBe(0);
    expect(output).toContain("sample 1/1: achieved");
    expect(output).toContain("1 of 1 samples achieved for market.cheapest-listings");
  });

  it("names the problem when the module exports no FluxNode", async () => {
    writeFileSync(path.join(project, "empty.mjs"), "export const nothing = 1;\n");
    expect(await runCli(["learn", "empty.mjs"], io())).toBe(2);
    expect(errors).toContain("exports no FluxNode");
  });
});

describe("fluxiq dev", () => {
  it("says how to install the engine when it is not there", async () => {
    expect(await runCli(["dev"], io())).toBe(1);
    expect(errors).toContain("pnpm add -D fluxiq");
  });

  it("hands over to the engine's own fluxiq dev, with its flags and its exit code", async () => {
    const engineDirectory = path.join(project, "node_modules", "fluxiq");
    mkdirSync(engineDirectory, { recursive: true });
    writeFileSync(path.join(engineDirectory, "package.json"), JSON.stringify({ name: "fluxiq", bin: { fluxiq: "bin.js" } }));
    writeFileSync(path.join(engineDirectory, "bin.js"), `require("node:fs").writeFileSync(require("node:path").join(process.cwd(), "dev-args.json"), JSON.stringify(process.argv.slice(2)));\nprocess.exit(7);\n`);
    expect(await runCli(["dev", "--no-panel"], io())).toBe(7);
    expect(existsSync(path.join(project, "dev-args.json"))).toBe(true);
    expect(JSON.parse(readFileSync(path.join(project, "dev-args.json"), "utf8"))).toEqual(["dev", "--no-panel"]);
  });
});
