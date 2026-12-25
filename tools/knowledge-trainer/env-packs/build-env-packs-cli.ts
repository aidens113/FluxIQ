import { rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeKnowledgePackToModelDb } from "../../../packages/fluxiq/src/framework/persistence/automation/connections/model-db/index.ts";
import { verifyKnowledgeBase } from "../../../packages/fluxiq/src/runtime/connections/index.ts";
import { buildCliDevopsEnvPack } from "./cli-devops-pack.ts";
import { writeSampledPriorSnapshots } from "./dataset-sampler.ts";
import { buildDesktopMobileEnvPack } from "./desktop-mobile-pack.ts";
import type { AssembledEnvPack } from "./ir-builders.ts";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../../..");

export const DEFAULT_DESKTOP_MOBILE_FXKM_PATH = path.join(
  REPO_ROOT,
  ".fluxiq",
  "models",
  "env-desktop-mobile.fxkm"
);
export const DEFAULT_CLI_DEVOPS_FXKM_PATH = path.join(
  REPO_ROOT,
  ".fluxiq",
  "models",
  "env-cli-devops.fxkm"
);

export type BuiltEnvPackSummary = {
  readonly id: string;
  readonly outputPath: string;
  readonly fileSizeBytes: number;
  readonly facts: number;
  readonly lexicon: number;
  readonly rules: number;
  readonly digest: string;
  readonly verifierErrors: number;
  readonly verifierWarnings: number;
  readonly remainingIsACycles: number;
  readonly license: string;
};

async function writeVerifiedPackFxkm(
  assembled: AssembledEnvPack,
  outputPath: string
): Promise<BuiltEnvPackSummary> {
  const verification = verifyKnowledgeBase([assembled.pack], undefined, {
    rejectShadowedRules: true
  });
  const errors = verification.issues.filter((issue) => issue.severity === "error");
  const warnings = verification.issues.filter((issue) => issue.severity === "warning");
  if (errors.length > 0) {
    const details = errors.map((e) => `${e.code}: ${e.message}`).join(" | ");
    throw new Error(`env_pack.verifier_failed:${assembled.pack.id}:${details}`);
  }

  const stagedPath = `${outputPath}.building-${String(process.pid)}.fxkm`;
  let promoted = false;
  try {
    const meta = await writeKnowledgePackToModelDb({
      filePath: stagedPath,
      pack: assembled.pack,
      bulkMode: true,
      cyclesQuarantined: true
    });
    const fileSizeBytes = (await stat(stagedPath)).size;
    await rename(stagedPath, outputPath);
    promoted = true;

    return {
      id: assembled.pack.id,
      outputPath,
      fileSizeBytes,
      facts: assembled.pack.facts.length,
      lexicon: assembled.pack.lexicon.length,
      rules: assembled.pack.rules.length,
      digest: meta.digest,
      verifierErrors: errors.length,
      verifierWarnings: warnings.length,
      remainingIsACycles: assembled.isACycleStats.remainingCycles,
      license: (assembled.pack.license ?? "").split("\n")[0] ?? ""
    };
  } finally {
    if (!promoted) {
      await rm(stagedPath, { force: true });
    }
  }
}

/** Builds both strictly permissive L2 environment `.fxkm` packs with zero LLM calls. */
export async function buildCrossEnvL2Packs(options: {
  readonly refresh?: boolean;
  readonly desktopMobilePath?: string;
  readonly cliDevopsPath?: string;
  readonly write?: (text: string) => void;
} = {}): Promise<readonly BuiltEnvPackSummary[]> {
  const log = options.write ?? ((text: string) => void process.stdout.write(`${text}\n`));
  if (options.refresh === true) {
    log("Refreshing permissive upstream prior snapshots...");
    await writeSampledPriorSnapshots(path.join(THIS_DIR, "data"));
  }

  const desktopMobile = buildDesktopMobileEnvPack();
  const cliDevops = buildCliDevopsEnvPack();

  const summaries = [
    await writeVerifiedPackFxkm(
      desktopMobile,
      options.desktopMobilePath ?? DEFAULT_DESKTOP_MOBILE_FXKM_PATH
    ),
    await writeVerifiedPackFxkm(
      cliDevops,
      options.cliDevopsPath ?? DEFAULT_CLI_DEVOPS_FXKM_PATH
    )
  ];

  log("=== FluxIQ Cross-Environment L2 FXKM Packs (0 LLM calls, strictly permissive) ===");
  for (const s of summaries) {
    log(
      `${s.id}: ${s.outputPath} (${String(s.fileSizeBytes)} bytes) | facts=${String(s.facts)} lexicon=${String(s.lexicon)} rules=${String(s.rules)} | verifierErrors=${String(s.verifierErrors)} warnings=${String(s.verifierWarnings)} cycles=${String(s.remainingIsACycles)} | ${s.license} | digest=${s.digest}`
    );
  }
  return summaries;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  await buildCrossEnvL2Packs({ refresh: process.argv.includes("--refresh") });
}
