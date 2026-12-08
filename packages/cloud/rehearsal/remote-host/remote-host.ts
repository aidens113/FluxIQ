import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { nodeCommandRunner } from "../../src/command/index.ts";
import { CLOUD_PROJECT_LABEL } from "../../src/plan/index.ts";

// A rehearsal "remote" host for the remote driver, on this machine: one
// container running a Docker engine (Docker-in-Docker) and sshd, built from
// this folder's Dockerfile. Everything it creates here carries
// com.fluxiq.cloud.project=<project>.
//
//   node --experimental-strip-types rehearsal/remote-host/remote-host.ts up --config <rehearsal config> [--project <name>]
//   node --experimental-strip-types rehearsal/remote-host/remote-host.ts down --config <rehearsal config> [--project <name>]
//
// up builds the host's image, makes a key pair for it (kept in
// <config dir>/.fluxiq/remote-host/<project>/, never anywhere else), starts the
// container with SSH, HTTP and HTTPS on free loopback ports (never 4000),
// waits for its sshd and engine, writes a known_hosts file holding exactly its
// host key, and writes the config fluxiq-cloud uses there: the rehearsal
// config with the project, those ports and the remote section filled in. A
// second up reuses a running host. down removes the container, its engine's
// volume and its image (by label only) and that folder.

const RESERVED_PORTS = new Set([4000]);
const runner = nodeCommandRunner((text) => process.stdout.write(text));
const here = path.dirname(fileURLToPath(import.meta.url));

type HostRecord = { ssh: number; http: number; https: number };

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const option = (name: string) => {
    const index = rest.indexOf(name);
    return index === -1 ? undefined : rest[index + 1];
  };
  const configPath = option("--config");
  if ((command !== "up" && command !== "down") || configPath === undefined) {
    throw new Error("Usage: remote-host.ts up|down --config <rehearsal config> [--project <name>]");
  }
  const configFile = path.resolve(configPath);
  const config = JSON.parse(readFileSync(configFile, "utf8")) as Record<string, unknown>;
  const project = option("--project") ?? String(config.project);
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(project)) throw new Error(`${project} is not a project name.`);
  const configDir = path.dirname(configFile);
  const folder = path.join(configDir, ".fluxiq", "remote-host", project);
  const names = { image: `fluxiq-cloud/remote-host:${project}`, container: `fluxiq-cloud-remote-host-${project}`, volume: `fluxiq-cloud-remote-host-${project}-docker` };
  if (command === "down") await down(project, folder);
  else await up(project, folder, names, config, configDir);
}

async function up(project: string, folder: string, names: { image: string; container: string; volume: string }, config: Record<string, unknown>, configDir: string): Promise<void> {
  const label = `${CLOUD_PROJECT_LABEL}=${project}`;
  mkdirSync(folder, { recursive: true });
  const recordFile = path.join(folder, "host.json");
  let record: HostRecord | null = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, "utf8")) as HostRecord : null;
  const running = (await docker(["container", "inspect", "--format", "{{.State.Running}}", names.container])).stdout.trim() === "true";

  if (!running || record === null) {
    if ((await docker(["container", "inspect", names.container])).code === 0) await must(["rm", "--force", names.container]);
    console.log(`Image: building ${names.image}.`);
    await must(["build", "--label", label, "--tag", names.image, here], { echo: true });
    const key = path.join(folder, "id_ed25519");
    if (!existsSync(key)) {
      const made = await runner.run("ssh-keygen", { args: ["-q", "-t", "ed25519", "-N", "", "-C", `fluxiq-cloud-rehearsal-${project}`, "-f", key] });
      if (made.code !== 0) throw new Error(`ssh-keygen exited ${made.code}: ${made.stderr.trim()}`);
    }
    const publicKey = readFileSync(`${key}.pub`, "utf8").trim();
    record = { ssh: await freePort(), http: await freePort(), https: await freePort() };
    if ((await docker(["volume", "inspect", names.volume])).code !== 0) await must(["volume", "create", "--label", label, names.volume]);
    console.log(`Host: starting ${names.container} (SSH on 127.0.0.1:${record.ssh}, HTTP ${record.http}, HTTPS ${record.https}).`);
    await must([
      "run", "--detach", "--privileged", "--name", names.container, "--hostname", "remote-host", "--label", label,
      "--env", `FLUXIQ_REHEARSAL_AUTHORIZED_KEY=${publicKey}`,
      "--volume", `${names.volume}:/var/lib/docker`,
      "--publish", `127.0.0.1:${record.ssh}:22`,
      "--publish", `127.0.0.1:${record.http}:${record.http}`,
      "--publish", `127.0.0.1:${record.https}:${record.https}`,
      names.image
    ]);
    writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`);
  }

  console.log("Host: waiting for its sshd and its Docker engine.");
  const hostKey = await waitFor(names.container, ["cat", "/etc/ssh/ssh_host_ed25519_key.pub"]);
  await waitFor(names.container, ["docker", "version", "--format", "{{.Server.Version}}"]);
  const [type = "", body = ""] = hostKey.trim().split(/\s+/u);
  writeFileSync(path.join(folder, "known_hosts"), `[127.0.0.1]:${record.ssh} ${type} ${body}\n`);

  const resolve = (value: unknown) => path.resolve(configDir, String(value)).replace(/\\/gu, "/");
  const environments = config.environments as { runner: Record<string, unknown> } | undefined;
  const source = config.source as { root: string };
  const remote = config.remote as Record<string, unknown>;
  const derived: Record<string, unknown> = {
    ...config,
    project,
    source: { ...source, root: resolve(source.root) },
    stateDir: resolve(".fluxiq/cloud"),
    ports: { http: record.http, https: record.https },
    remote: { ...remote, host: "127.0.0.1", port: record.ssh, identityFile: path.join(folder, "id_ed25519").replace(/\\/gu, "/"), knownHostsFile: path.join(folder, "known_hosts").replace(/\\/gu, "/") },
    ...(environments === undefined ? {} : { environments: { ...environments, runner: { ...environments.runner, context: resolve(environments.runner.context) } } })
  };
  delete derived.$schema;
  const derivedFile = path.join(folder, "fluxiq-cloud.config.json");
  writeFileSync(derivedFile, `${JSON.stringify(derived, null, 2)}\n`);
  console.log(`Host: ready. Deploy with: fluxiq-cloud up --config ${derivedFile.replace(/\\/gu, "/")}`);
}

async function down(project: string, folder: string): Promise<void> {
  const filter = ["--filter", `label=${CLOUD_PROJECT_LABEL}=${project}`];
  const list = async (args: string[]) => (await must(args)).split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  // Only the host's own resources: its container, its engine's volume, its image (each named and labelled).
  const containers = (await list(["ps", "--all", ...filter, "--format", "{{.Names}}"])).filter((name) => name === `fluxiq-cloud-remote-host-${project}`);
  if (containers.length > 0) await must(["rm", "--force", "--volumes", ...containers]);
  const volumes = (await list(["volume", "ls", "--quiet", ...filter])).filter((name) => name === `fluxiq-cloud-remote-host-${project}-docker`);
  if (volumes.length > 0) await must(["volume", "rm", ...volumes]);
  const images = (await list(["image", "ls", ...filter, "--format", "{{.Repository}}:{{.Tag}}"])).filter((reference) => reference === `fluxiq-cloud/remote-host:${project}`);
  for (const reference of images) await must(["image", "rm", reference]);
  rmSync(folder, { recursive: true, force: true });
  console.log(`Host: removed ${containers.length} container(s), ${volumes.length} volume(s), ${images.length} image(s) and ${folder}.`);
}

/** Runs a command in the host until it succeeds, or fails once the host has stopped. */
async function waitFor(container: string, command: string[]): Promise<string> {
  for (;;) {
    const result = await docker(["exec", container, ...command]);
    if (result.code === 0) return result.stdout;
    const state = await docker(["container", "inspect", "--format", "{{.State.Running}}", container]);
    if (state.stdout.trim() !== "true") {
      const logs = await docker(["logs", container]);
      throw new Error(`${container} stopped before "${command.join(" ")}" succeeded:\n${logs.stdout}${logs.stderr}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        server.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0));
      });
    });
    if (port !== 0 && !RESERVED_PORTS.has(port)) return port;
  }
}

function docker(args: string[]) {
  return runner.run("docker", { args });
}

async function must(args: string[], options: { echo?: boolean } = {}): Promise<string> {
  const result = await runner.run("docker", { args, ...(options.echo === true ? { echo: true } : {}) });
  if (result.code !== 0) throw new Error(`docker ${args.slice(0, 2).join(" ")} exited ${result.code}: ${result.stderr.trim()}`);
  return result.stdout;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
