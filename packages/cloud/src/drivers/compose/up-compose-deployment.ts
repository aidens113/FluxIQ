import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLOUD_PROJECT_LABEL, writeBundle, type CloudPlan } from "../../plan/index.ts";
import { ensureSecrets } from "../../secrets/index.ts";
import { cloudStateStore, type CloudState } from "../../state/index.ts";
import { DockerCli, type ComposeTarget } from "../local-docker/docker-cli.ts";
import { currentUserTrust } from "../local-docker/current-user-trust.ts";
import { readBaseImage } from "../local-docker/read-base-image.ts";
import { syncSecretsVolume } from "../local-docker/sync-secrets-volume.ts";
import type { DeploymentHost, DriverContext, UpOptions } from "../types.ts";
import { buildRunnerImage } from "./build-runner-image.ts";
import { ensureRunnersNetwork } from "./ensure-runners-network.ts";
import { exportAcmeRoot } from "./export-acme-root.ts";
import { exportLocalCa } from "./export-local-ca.ts";
import { union } from "./union.ts";

/**
 * Makes a plan real with Docker Compose on the host's engine (this machine,
 * or a remote host over SSH). Images are built on this machine and delivered
 * to the host's engine with the same id, never rebuilt there. Each step
 * records what it creates in the state file before going on, so `down` can
 * remove a half-finished `up`. A second `up` finds everything present and
 * changes nothing: secrets are never regenerated, an image is built only when
 * missing (or with --build) and delivered only when the host's differs, and
 * Compose leaves running services alone.
 */
export async function upComposeDeployment(plan: CloudPlan, options: UpOptions, context: DriverContext, host: DeploymentHost): Promise<CloudState> {
  const unreachable = await host.unreachable();
  if (unreachable !== null) throw new Error(`${unreachable} Then run up again.`);
  const local = new DockerCli(context.runner);
  const engine = new DockerCli(host.engine);
  if (!host.buildsOnEngine && !(await local.isRunning())) throw new Error("Docker is not running on this machine, where the images are built before they are sent to the server. Start Docker Desktop (docker desktop start) or the Docker service, then run up again.");
  const previous = await cloudStateStore.read(plan.stateFile);
  const state: CloudState = {
    ...(previous ?? cloudStateStore.empty(plan)),
    profile: plan.config.profile, driver: plan.config.driver, bundleDir: plan.bundleDir, composeDir: plan.composeDir, composeFiles: plan.composeFiles,
    composeEnvFile: plan.composeEnvFile, coreImage: plan.coreImage, publicOrigin: plan.publicOrigin, mailUi: plan.mailUi
  };
  const record = async (change: Partial<CloudState>) => {
    Object.assign(state, change);
    await cloudStateStore.write(state);
  };
  const recordBuildPull = (references: readonly string[]) => host.buildsOnEngine
    ? record({ pulledImages: union(state.pulledImages, references) })
    : record({ buildPulledImages: union(state.buildPulledImages, references) });

  context.log("Secrets: checking the files the deployment mounts.");
  const generated = await ensureSecrets(plan.secrets);
  await record({ phase: "starting", generatedSecrets: union(state.generatedSecrets, generated) });
  for (const file of generated) context.log(`  generated ${file}`);

  const build = options.build || !(await local.imageExists(plan.coreImage)) && !(await engine.imageExists(plan.coreImage));
  const baseImage = build ? readBaseImage(await readFile(plan.dockerfile, "utf8")) : null;
  const absent: string[] = [];
  for (const reference of plan.pulledImages) if (!(await engine.imageExists(reference))) absent.push(reference);
  await record({ pulledImages: union(state.pulledImages, absent) });
  if (baseImage !== null && !(await local.imageExists(baseImage))) await recordBuildPull([baseImage]);

  await writeBundle(plan, plan.bundleDir);
  await host.placeBundle(plan);
  context.log(`Bundle: wrote ${plan.bundleDir}${plan.composeDir === plan.bundleDir ? "" : ` and placed it at ${plan.composeDir} on ${host.description}`}`);
  await ensureRunnersNetwork(engine, plan, state, record);

  // Builds run on this machine, from the bundle written here.
  const buildTarget: ComposeTarget = { bundleDir: plan.bundleDir, project: plan.project, composeEnvFile: plan.composeEnvFile, composeFiles: plan.composeFiles };
  if (build) {
    context.log(`Image: building ${plan.coreImage} from ${plan.dockerfile} (this takes a while the first time).`);
    await mustCompose(local, buildTarget, ["build", "fluxiq"], "Building Core's image");
  }
  const delivered = [plan.coreImage];
  const composeEnv: Record<string, string> = {};
  if (plan.environments !== null) {
    await buildRunnerImage(local, engine, plan, plan.environments, options.build, recordBuildPull, context);
    delivered.push(plan.environments.image);
  }
  if (!host.buildsOnEngine) await record({ sentImages: union(state.sentImages, delivered) });
  await host.deliverImages(plan, delivered);
  if (plan.environments !== null) {
    composeEnv.FLUXIQ_DOCKER_SOCKET_GROUP = await engineSocketGroup(engine, plan);
    context.log(`Environments: Core's docker driver reaches the engine socket in group ${composeEnv.FLUXIQ_DOCKER_SOCKET_GROUP}.`);
  }
  context.log(`Secrets: copying them into the ${plan.secretsVolume} volume, owned by Core's user and readable only by it.`);
  await syncSecretsVolume(engine, plan);
  context.log("Compose: starting the services and waiting until they are healthy.");
  const target: ComposeTarget = { ...buildTarget, bundleDir: plan.composeDir };
  await mustCompose(engine, target, ["up", "--detach", "--wait", "--remove-orphans", "--no-build"], "Starting the services", composeEnv);

  if (plan.exportedCa !== null) {
    const pem = plan.acmeSink === null ? await exportLocalCa(engine, target, context) : await exportAcmeRoot(engine, target, plan, plan.acmeSink, await readOptional(plan.exportedCa), context);
    await mkdir(path.dirname(plan.exportedCa), { recursive: true });
    await writeFile(plan.exportedCa, pem, "utf8");
    await record({ exportedCa: plan.exportedCa });
    context.log(`TLS: the rehearsal's root certificate is at ${plan.exportedCa}; clients pin it.`);
    if (plan.config.tls.trustLocalCa) await trustLocally(pem, plan.exportedCa, state, record, context);
    const authority = plan.environments?.authoritySecret ?? null;
    if (authority !== null) {
      await syncSecretsVolume(engine, plan, { [authority]: pem });
      context.log("Environments: dedicated browsers trust the rehearsal's root (it is public), read by Core when it creates one.");
    }
  }
  await record({ phase: "up" });
  return state;
}

/** The group that owns the engine's socket, as Core's container sees it, so Core joins it and nothing more. */
async function engineSocketGroup(engine: DockerCli, plan: CloudPlan): Promise<string> {
  const stdout = await engine.must(["run", "--rm", "--network", "none", "--label", `${CLOUD_PROJECT_LABEL}=${plan.project}`, "--read-only", "--cap-drop", "ALL",
    "--volume", "/var/run/docker.sock:/var/run/docker.sock:ro", "--entrypoint", "stat", plan.coreImage, "-c", "%g", "/var/run/docker.sock"], "Finding the engine socket's group");
  const group = stdout.trim();
  if (!/^[0-9]+$/u.test(group)) throw new Error(`The engine socket's group is not a number: ${group}`);
  return group;
}

async function mustCompose(docker: DockerCli, target: ComposeTarget, args: string[], step: string, env: Record<string, string> = {}): Promise<void> {
  const result = await docker.compose(target, args, { echo: true, env });
  if (result.code !== 0) throw new Error(`${step} failed (docker compose exited ${result.code}). "fluxiq-cloud status" shows each service; "fluxiq-cloud down" removes what was created.`);
}

async function readOptional(file: string): Promise<string | null> {
  try { return await readFile(file, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function trustLocally(pem: string, file: string, state: CloudState, record: (change: Partial<CloudState>) => Promise<void>, context: DriverContext): Promise<void> {
  const thumbprint = currentUserTrust.thumbprint(pem);
  if (state.trustedCa?.thumbprint === thumbprint) return;
  if (state.trustedCa !== null) await currentUserTrust.remove(context.runner, state.trustedCa.thumbprint);
  await currentUserTrust.add(context.runner, context.platform, file);
  await record({ trustedCa: { thumbprint } });
  context.log("TLS: the rehearsal's root certificate is trusted for the current Windows user; down removes it.");
}
