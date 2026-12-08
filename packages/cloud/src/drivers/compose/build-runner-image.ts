import { readFile } from "node:fs/promises";
import path from "node:path";
import { CLOUD_PROJECT_LABEL, type CloudPlan, type PlannedEnvironments } from "../../plan/index.ts";
import type { DockerCli } from "../local-docker/index.ts";
import { readBaseImage } from "../local-docker/read-base-image.ts";
import type { DriverContext } from "../types.ts";

/**
 * Builds the dedicated browsers' runner image on this machine when neither
 * this machine nor the deployment's engine has it (or with --build): first
 * the config's `prepare` commands in the context (the checkout's own build of
 * what the image copies, so `up` needs no manual step), then `docker build`,
 * labelled with the project so `down` removes it. Its base image is recorded
 * when it was absent, as Core's is.
 */
export async function buildRunnerImage(local: DockerCli, engine: DockerCli, plan: CloudPlan, environments: PlannedEnvironments, rebuild: boolean, recordPulled: (references: readonly string[]) => Promise<void>, context: DriverContext): Promise<void> {
  if (!rebuild && (await local.imageExists(environments.image) || await engine.imageExists(environments.image))) return;
  for (const command of environments.prepare) {
    const [program = "", ...args] = command;
    context.log(`Runner: ${command.join(" ")} (in ${environments.context}).`);
    // A program such as pnpm is a .cmd shim on Windows, which only cmd.exe runs; the config allows plain characters only, so cmd.exe reads them as written.
    const result = context.platform === "win32"
      ? await context.runner.run("cmd.exe", { args: ["/d", "/c", program, ...args], cwd: environments.context, echo: true })
      : await context.runner.run(program, { args, cwd: environments.context, echo: true });
    if (result.code !== 0) throw new Error(`Preparing the runner image failed: "${command.join(" ")}" exited ${result.code} in ${environments.context}. Its output is above.`);
  }
  const dockerfile = path.join(environments.context, environments.dockerfile);
  const base = readBaseImage(await readFile(dockerfile, "utf8"));
  if (base !== null && !(await local.imageExists(base))) await recordPulled([base]);
  context.log(`Image: building ${environments.image} from ${dockerfile}.`);
  const result = await local.run(["build", "--label", `${CLOUD_PROJECT_LABEL}=${plan.project}`, "--label", "com.fluxiq.cloud.role=runner", "--tag", environments.image, "--file", dockerfile, environments.context], { echo: true });
  if (result.code !== 0) throw new Error(`Building the runner image failed (docker exited ${result.code}); its output is above. ${environments.prepare.length === 0 ? "The config's environments.runner.prepare names no command to build what the Dockerfile copies. " : ""}"fluxiq-cloud down" removes what was created.`);
}
