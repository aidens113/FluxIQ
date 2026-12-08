import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { CommandRequest, CommandResult, CommandRunner } from "../../command/index.ts";
import type { CloudRemote } from "../../config/index.ts";
import type { CloudPlan } from "../../plan/index.ts";
import type { CloudState } from "../../state/index.ts";
import { DockerCli } from "../local-docker/index.ts";
import type { DeploymentHost, DriverContext } from "../types.ts";
import { shellCommand } from "./shell-command.ts";
import { shellQuote as quoted } from "./shell-quote.ts";
import { sshArguments } from "./ssh-arguments.ts";
import { tarArchive, type TarEntry } from "./tar-archive.ts";

/**
 * A Linux host reached with the system ssh as a deployment's host. Every
 * `docker` command runs there through one ssh call, its words quoted for the
 * host's shell, its standard input (a secret, an image archive) carried by
 * ssh's own: no secret is ever an argument, a variable, or a file on the
 * host. The bundle written on this machine is sent as a tar archive into the
 * configured folder's deploy/ (replacing an earlier one); images built here
 * are sent with `docker save` and `docker load`, only when the host's image
 * of that name differs, and are never built there.
 */
export function remoteHost(remote: CloudRemote, context: DriverContext): DeploymentHost {
  const description = `${remote.user}@${remote.host}:${remote.port}`;
  const ssh = (command: string, request: Omit<CommandRequest, "args"> = {}): Promise<CommandResult> =>
    context.runner.run("ssh", { ...request, args: [...sshArguments(remote), command] });
  const engine: CommandRunner = {
    async run(command, request) {
      if (command !== "docker") throw new Error(`Only docker runs on the remote host, not ${command}.`);
      const { args, cwd, env, ...rest } = request;
      return ssh(shellCommand(["docker", ...args], { ...(cwd === undefined ? {} : { cwd }), ...(env === undefined ? {} : { env }) }), rest);
    }
  };
  const local = new DockerCli(context.runner);
  const remoteDocker = new DockerCli(engine);

  return {
    description,
    buildsOnEngine: false,
    engine,
    async unreachable() {
      const answer = await ssh(shellCommand(["docker", "version", "--format", "{{.Server.Version}}"]));
      if (answer.code === 0) return null;
      return `Docker on ${description} could not be reached over SSH (ssh exited ${answer.code}${lastLine(answer.stderr)}). Check remote.host and remote.port, that the host's key is in ${remote.knownHostsFile}, that ${remote.identityFile} is the key ${remote.user} accepts, and that ${remote.user} may run docker.`;
    },
    async placeBundle(plan) {
      const entries: TarEntry[] = [];
      const folders = new Set<string>();
      for (const relative of Object.keys(plan.files)) {
        const parts = relative.split("/");
        for (let depth = 1; depth < parts.length; depth += 1) folders.add(parts.slice(0, depth).join("/"));
      }
      for (const folder of [...folders].sort()) entries.push({ path: folder, content: null });
      for (const relative of Object.keys(plan.files)) entries.push({ path: relative, content: await readFile(path.join(plan.bundleDir, relative)) });
      const archive = tarArchive(entries, Math.floor(Date.now() / 1000));
      const target = plan.composeDir;
      const result = await ssh(`rm -rf ${quoted(target)} && mkdir -p ${quoted(target)} && tar -x -f - -C ${quoted(target)}`, { input: archive });
      if (result.code !== 0) throw new Error(`Writing the bundle to ${target} on ${description} failed (ssh exited ${result.code}${lastLine(result.stderr)}).`);
    },
    async hasBundle(state: CloudState) {
      return (await ssh(`test -f ${quoted(`${state.composeDir}/${state.composeEnvFile}`)}`)).code === 0;
    },
    async removeBundle(state: CloudState) {
      if ((await ssh(`test -d ${quoted(state.composeDir)}`)).code !== 0) return 0;
      const result = await ssh(`rm -rf ${quoted(state.composeDir)}`);
      if (result.code !== 0) throw new Error(`Removing the bundle ${state.composeDir} on ${description} failed (ssh exited ${result.code}${lastLine(result.stderr)}).`);
      return 1;
    },
    async deliverImages(plan: CloudPlan, references: readonly string[]) {
      for (const reference of references) {
        const here = await imageId(local, reference);
        const there = await imageId(remoteDocker, reference);
        if (here === null) {
          if (there !== null) continue;
          throw new Error(`${reference} is neither on this machine nor on ${description}; run up with --build.`);
        }
        if (here === there) continue;
        const archive = path.join(plan.config.stateDir, `${reference.replace(/[^A-Za-z0-9._-]/gu, "_")}.image.tar`);
        try {
          context.log(`Image: sending ${reference} to ${description} (docker save, then docker load there).`);
          await local.must(["image", "save", "--output", archive, reference], `Saving ${reference}`);
          await remoteDocker.must(["image", "load", "--quiet"], `Loading ${reference} on ${description}`, { inputFile: archive });
        } finally {
          await rm(archive, { force: true });
        }
        const loaded = await imageId(remoteDocker, reference);
        if (loaded !== here) throw new Error(`${reference} on ${description} is ${loaded ?? "absent"} after loading, not ${here}.`);
      }
    }
  };
}

async function imageId(docker: DockerCli, reference: string): Promise<string | null> {
  const result = await docker.run(["image", "inspect", "--format", "{{.Id}}", reference]);
  return result.code === 0 ? result.stdout.trim() : null;
}

function lastLine(stderr: string): string {
  const line = stderr.trim().split(/\r?\n/u).filter(Boolean).at(-1);
  return line === undefined ? "" : `: ${line}`;
}
