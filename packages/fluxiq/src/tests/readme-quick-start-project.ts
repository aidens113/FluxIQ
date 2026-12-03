// What the README quick-start test runs on (`./readme-quick-start.test.ts`): the README's code blocks, the quick
// start's own files (`docs/fluxnodes/quick-start/`), and a throwaway project that holds them as a reader's would,
// bundled against this repository's sources so the test needs no built package.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { JsonObject } from "../core/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../runtime/llm/index.ts";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const QUICK_START = path.join(ROOT, "docs", "fluxnodes", "quick-start");
const TOOLS = path.join(ROOT, "packages", "fluxiq", "node_modules");

/** The quick start's files, in the order the README shows them. */
export const QUICK_START_FILES = ["shop.mjs", "shop-client.mjs", "buy-mug.mjs", "run.mjs", "check-shop.mjs"] as const;

/** The id of the README's environment (`shop.mjs`): its actions are library nodes named after it. */
const SHOP_ID = "shop";

/** One scripted model decision, or one made from what the model was sent. */
export type ShopDecision = JsonObject | ((request: AutomationStudioLlmTaskRequest) => JsonObject);

/** A model's call of one of the shop's actions through Core's own `core.run_node`. */
export function shopAction(callId: string, action: string, parameters: JsonObject, consequences: readonly string[] = []): JsonObject {
  return { kind: "tool_call", callId, toolId: "core.run_node", input: { node: `${SHOP_ID}.${action}`, parameters, consequences: [...consequences] } };
}

/** One fenced block of a Markdown file: its language, its text and the line its fence opens on. */
export type ReadmeBlock = { language: string; text: string; line: number };

/** Every fenced block of the README, in order. */
export async function readmeBlocks(): Promise<ReadmeBlock[]> {
  const lines = (await readFile(path.join(ROOT, "README.md"), "utf8")).split(/\r?\n/u);
  const blocks: ReadmeBlock[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const open = /^```(\w+)/u.exec(lines[at]!);
    if (!open) continue;
    const end = lines.indexOf("```", at + 1);
    if (end < 0) throw new Error(`the README's block on line ${at + 1} never closes`);
    blocks.push({ language: open[1]!, text: `${lines.slice(at + 1, end).join("\n")}\n`, line: at + 1 });
    at = end;
  }
  return blocks;
}

/** The whole README as it is written, code and diagrams included. */
export async function readmeText(): Promise<string> {
  return (await readFile(path.join(ROOT, "README.md"), "utf8")).replaceAll("\r\n", "\n");
}

/** The README's own words, line by line: no fenced block, no inline code, and no link's target. */
export async function readmeProse(): Promise<string[]> {
  const text = (await readFile(path.join(ROOT, "README.md"), "utf8")).replaceAll("\r\n", "\n");
  return text.replace(/^```[\s\S]*?^```$/gmu, "").replace(/`[^`\n]*`/gu, "").replace(/\]\([^)]*\)/gu, "]").split("\n");
}

/** The file a `js` block says it is, in its first line (`// shop.mjs`). */
export function fileOfBlock(block: ReadmeBlock): string | undefined {
  return block.language === "js" ? /^\/\/ ([\w.-]+\.mjs)\n/u.exec(block.text)?.[1] : undefined;
}

/** One quick-start file as it stands on disk. */
export async function quickStartFile(name: string): Promise<string> {
  return (await readFile(path.join(QUICK_START, name), "utf8")).replaceAll("\r\n", "\n");
}

/**
 * Type-checks the files in `directory` as a strict TypeScript project does, JavaScript included, against this
 * repository's sources; answers what the compiler printed and its exit code.
 */
export async function typecheck(directory: string, files: readonly string[]): Promise<{ code: number | null; output: string }> {
  await writeFile(path.join(directory, "tsconfig.json"), JSON.stringify({
    extends: slashed(path.join(ROOT, "tsconfig.base.json")),
    compilerOptions: {
      noEmit: true, allowJs: true, checkJs: true, types: ["node"], typeRoots: [slashed(path.join(TOOLS, "@types"))],
      baseUrl: slashed(ROOT),
      paths: {
        "@fluxiq/contracts/*": ["packages/contracts/src/*.ts"],
        "@fluxiq/sdk": ["packages/sdk/src/index.ts"],
        "@fluxiq/sdk/client": ["packages/sdk/src/client.ts"],
        "@fluxiq/client-gateway-websocket": ["packages/client-gateway-websocket/src/index.ts"]
      }
    },
    files
  }));
  return await ended(node([path.join(TOOLS, "typescript", "bin", "tsc"), "-p", directory, "--pretty", "false"], process.env));
}

/**
 * The quick start's files as a reader's project holds them, each bundled from the README's own text into `directory`.
 * The one change made to that text is the gateway's address, which the README fixes at its default port and a test
 * must not share with anything else on the machine.
 */
export async function writeProject(directory: string, files: Readonly<Record<string, string>>, gatewayUrl?: string): Promise<void> {
  const source = path.join(directory, "source");
  await mkdir(source, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(path.join(source, name), gatewayUrl === undefined ? text : text.replace("ws://127.0.0.1:4777/client", gatewayUrl));
  }
  for (const name of Object.keys(files)) await bundle(path.join(source, name), path.join(directory, name));
}

async function bundle(entry: string, outfile: string): Promise<void> {
  await build({
    entryPoints: [entry], outfile, bundle: true, platform: "node", format: "esm", logLevel: "error",
    alias: {
      "@fluxiq/sdk": path.join(ROOT, "packages", "sdk", "src", "index.ts"),
      "@fluxiq/client-gateway-websocket": path.join(ROOT, "packages", "client-gateway-websocket", "src", "index.ts"),
      "@fluxiq/contracts": path.join(ROOT, "packages", "contracts", "src")
    }
  });
}

/** Starts a Node program. */
export function node(args: readonly string[], env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
}

/** What a program printed and its exit code, once it ends. */
export async function ended(child: ChildProcess): Promise<{ code: number | null; output: string }> {
  const said = saidBy(child);
  return await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, output: said.join("") }));
  });
}

/** What a program prints, kept as it prints it. */
export function saidBy(child: ChildProcess): string[] {
  const said: string[] = [];
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (chunk: Buffer) => { said.push(chunk.toString("utf8")); });
  return said;
}

function slashed(file: string): string {
  return file.replaceAll("\\", "/");
}
