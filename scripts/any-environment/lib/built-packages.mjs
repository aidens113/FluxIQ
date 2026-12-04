// The built packages the harness runs on, linked by name.
//
// Everything here drives FluxIQ as an outside developer does: it imports `fluxiq`, `@fluxiq/sdk`,
// `@fluxiq/contracts` and `@fluxiq/client-gateway-websocket` by name, through each package's own
// `exports`, and so runs each package's built `dist`. Nothing imports a package's source. The
// names resolve through `scripts/any-environment/node_modules`, which this file fills with links
// to the workspace packages (git-ignored, made again whenever one is missing).
//
// A package that is not built, or whose build is older than its source, is refused in plain words
// before anything starts: a run on stale output would prove nothing about the source beside it.

import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** `scripts/any-environment`. */
export const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The repository the harness sits in. */
export const REPOSITORY_ROOT = path.resolve(HARNESS_ROOT, "..", "..");

/** Each package the harness uses: the name it is imported by, its folder under `packages/`, and its build step in the build cache. */
const PACKAGES = [
  { name: "@fluxiq/contracts", directory: "contracts", step: "contracts:build" },
  { name: "@fluxiq/client-gateway-websocket", directory: "client-gateway-websocket", step: "client-gateway-websocket:build" },
  { name: "@fluxiq/sdk", directory: "sdk", step: "sdk:build" },
  { name: "fluxiq", directory: "fluxiq", step: "fluxiq:build" }
];

/** Thrown when a package has no usable build. Its message says which, why, and the command that builds it. */
export class PackagesNotBuiltError extends Error {
  constructor(problems) {
    super(["The harness runs on the built packages, and these are not ready:", ...problems.map((problem) => `  ${problem}`), "Build them from the repository root with `pnpm build`, then run this again."].join("\n"));
    this.name = "PackagesNotBuiltError";
    this.problems = problems;
  }
}

/**
 * Links the packages under `node_modules` and checks that each one is built from the source beside it.
 * Throws `PackagesNotBuiltError` otherwise. Answers the engine's own `fluxiq` bin file, read from its manifest.
 */
export function useBuiltPackages() {
  // Checked once for the process: the packages do not change under a run.
  checked ??= linkAndCheck();
  return checked;
}

let checked;

/**
 * Links the packages under `node_modules` and checks only that each has a build at all. Enough to
 * read the worlds and list them; nothing may run on it. Throws `PackagesNotBuiltError` otherwise.
 */
export function linkBuiltPackages() {
  const problems = [];
  for (const each of PACKAGES) {
    const directory = path.join(REPOSITORY_ROOT, "packages", each.directory);
    const entry = path.join(directory, "dist", "index.js");
    if (!existsSync(entry)) problems.push(`${each.name} is not built: ${path.relative(REPOSITORY_ROOT, entry)} does not exist.`);
    link(each.name, directory);
  }
  if (problems.length > 0) throw new PackagesNotBuiltError(problems);
}

async function linkAndCheck() {
  linkBuiltPackages();
  const problems = [];
  const { decideStep } = await import(pathToFileURL(path.join(REPOSITORY_ROOT, "scripts", "build-cache", "index.mjs")).href);
  for (const each of PACKAGES) {
    const decided = await decideStep(each.step);
    if (decided.decision !== "reuse") problems.push(`${each.name} was built from other source than is here now (${decided.reason}).`);
  }
  if (problems.length > 0) throw new PackagesNotBuiltError(problems);
  return { engineBin: engineBin() };
}

/** The engine's `fluxiq` command, as its manifest names it: the file `npx fluxiq` runs. */
function engineBin() {
  const manifestPath = path.join(HARNESS_ROOT, "node_modules", "fluxiq", "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.fluxiq;
  if (typeof bin !== "string") throw new Error(`${manifestPath} names no fluxiq command.`);
  return path.resolve(path.dirname(manifestPath), bin);
}

/** Makes `node_modules/<name>` a link to the package folder, unless it is there already. */
function link(name, directory) {
  const target = path.join(HARNESS_ROOT, "node_modules", ...name.split("/"));
  if (existsSync(target)) return;
  mkdirSync(path.dirname(target), { recursive: true });
  try {
    symlinkSync(directory, target, "junction");
  } catch (error) {
    // Two harness processes may link at once: the one that lost finds the link made.
    if (error?.code !== "EEXIST") throw error;
  }
}
