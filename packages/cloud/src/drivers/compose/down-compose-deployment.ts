import { access, readdir, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { CLOUD_PROJECT_LABEL } from "../../plan/index.ts";
import { cloudStateStore, type CloudState } from "../../state/index.ts";
import { currentUserTrust } from "../local-docker/current-user-trust.ts";
import { DockerCli } from "../local-docker/docker-cli.ts";
import type { DeploymentHost, DownOptions, DownReport, DriverContext } from "../types.ts";

/**
 * Removes a deployment from the host's engine: Compose's own `down` first (a
 * graceful stop), then every container, network, volume and image carrying
 * the project label, then what the state file records (images pulled because
 * they were absent, the trusted certificate, generated secrets, the exported
 * certificate, the bundle, and on a remote host its copy of the bundle). When
 * the deployment runs elsewhere, the images built for it on this machine
 * (labelled) and the base images its builds pulled here go too. Nothing
 * unlabelled and unrecorded is ever touched. Running it on nothing succeeds,
 * so it is safe to repeat. With `keepData` the volumes, their secrets and the
 * state stay for the next `up`; with `keepImages` the images do.
 */
export async function downComposeDeployment(state: CloudState, options: DownOptions, context: DriverContext, host: DeploymentHost): Promise<DownReport> {
  const unreachable = await host.unreachable();
  if (unreachable !== null) throw new Error(`${unreachable} down cannot find what to remove until it can; then run down again.`);
  const engine = new DockerCli(host.engine);
  const report: DownReport = { removed: { containers: 0, networks: 0, volumes: 0, images: 0, files: 0 }, kept: [] };
  const { project } = state;

  if (await host.hasBundle(state)) {
    context.log("Compose: stopping the services.");
    const target = { bundleDir: state.composeDir, project, composeEnvFile: state.composeEnvFile, composeFiles: state.composeFiles };
    const result = await engine.compose(target, ["down", "--remove-orphans", ...(options.keepData ? [] : ["--volumes"])], { echo: true });
    if (result.code !== 0) context.log(`Compose down exited ${result.code}; removing what remains by label.`);
  }

  const containers = await engine.labelled("container", project);
  if (containers.length > 0) await engine.must(["rm", "--force", ...containers], "Removing this deployment's containers");
  report.removed.containers = containers.length;

  const networks = [...await engine.labelled("network", project)];
  for (const name of state.networks) if (await engine.labelOf("network", name) === project) networks.push(name);
  const uniqueNetworks = [...new Set(networks)];
  if (uniqueNetworks.length > 0) await engine.must(["network", "rm", ...uniqueNetworks], "Removing this deployment's networks");
  report.removed.networks = uniqueNetworks.length;

  if (!options.keepData) {
    const volumes = await engine.labelled("volume", project);
    if (volumes.length > 0) await engine.must(["volume", "rm", ...volumes], "Removing this deployment's volumes");
    report.removed.volumes = volumes.length;
  }

  if (!options.keepImages) {
    await removeImages(engine, project, state.pulledImages, report);
    if (!host.buildsOnEngine) {
      const local = new DockerCli(context.runner);
      if (await local.isRunning()) await removeSentImages(local, project, state.sentImages, state.buildPulledImages, report);
      else report.kept.push("the images built on this machine: Docker is not running here; run down again once it is");
    }
  }

  if (!options.keepData && state.trustedCa !== null) {
    if (!(await currentUserTrust.remove(context.runner, state.trustedCa.thumbprint))) report.kept.push(`trusted certificate ${state.trustedCa.thumbprint}: certutil could not remove it from the current user's Root store`);
  }

  report.removed.files += await host.removeBundle(state);
  const files = [state.bundleDir, ...(options.keepData ? [] : [...state.generatedSecrets, ...(state.exportedCa === null ? [] : [state.exportedCa])])];
  for (const file of files) {
    if (!(await exists(file))) continue;
    await rm(file, { recursive: true, force: true });
    report.removed.files += 1;
  }

  if (options.keepData) {
    await cloudStateStore.write({ ...state, phase: "stopped", pulledImages: options.keepImages ? state.pulledImages : [], buildPulledImages: options.keepImages ? state.buildPulledImages : [], sentImages: options.keepImages ? state.sentImages : [], networks: [] });
  } else {
    await cloudStateStore.remove(state.stateFile);
    await removeEmptyFolders([...state.generatedSecrets, ...(state.exportedCa === null ? [] : [state.exportedCa])].map((file) => path.dirname(file)), path.dirname(state.stateFile));
  }
  return report;
}

/** Removes the images labelled for the project on one engine, then the recorded pulled ones nothing else uses. */
async function removeImages(docker: DockerCli, project: string | null, pulled: readonly string[], report: DownReport): Promise<void> {
  for (const reference of project === null ? [] : await docker.labelled("image", project)) {
    await docker.must(["image", "rm", reference], `Removing the image ${reference}`);
    report.removed.images += 1;
  }
  for (const reference of pulled) {
    if (!(await docker.imageExists(reference))) continue;
    const result = await docker.run(["image", "rm", reference]);
    if (result.code === 0) report.removed.images += 1;
    else report.kept.push(`${reference}: pulled by up, but something else uses it now`);
  }
}

/**
 * On this machine, when the deployment runs elsewhere: the images it built
 * and sent (recorded), each only while it still carries the project's label,
 * then the base images its builds pulled. Anything else here carrying the
 * label (a rehearsal host's own image, say) is not this deployment's.
 */
async function removeSentImages(docker: DockerCli, project: string, sent: readonly string[], pulled: readonly string[], report: DownReport): Promise<void> {
  for (const reference of sent) {
    const label = await docker.run(["image", "inspect", "--format", `{{index .Config.Labels "${CLOUD_PROJECT_LABEL}"}}`, reference]);
    if (label.code !== 0 || label.stdout.trim() !== project) continue;
    await docker.must(["image", "rm", reference], `Removing the image ${reference}`);
    report.removed.images += 1;
  }
  await removeImages(docker, null, pulled, report);
}

/**
 * Removes the folders `down` emptied: the secrets and certificate folders,
 * the deployment's state folder, then the configured state folder holding
 * it. Never one with anything left in it, and nothing above the configured one.
 */
async function removeEmptyFolders(folders: readonly string[], stateDir: string): Promise<void> {
  for (const folder of [...new Set(folders), stateDir, path.dirname(stateDir)]) {
    let entries: string[];
    try { entries = await readdir(folder); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (entries.length === 0) await rmdir(folder);
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
