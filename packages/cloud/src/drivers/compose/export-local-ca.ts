import type { DriverContext } from "../types.ts";
import type { ComposeTarget, DockerCli } from "../local-docker/index.ts";

const CADDY_ROOT_CERTIFICATE = "/data/caddy/pki/authorities/local/root.crt";

/**
 * Waits for Caddy's local authority to exist (it is created as Caddy loads
 * its config) and answers its root certificate. The wait ends when the file
 * is there, or fails when Caddy is no longer running; never on a timer.
 */
export async function exportLocalCa(engine: DockerCli, target: ComposeTarget, context: DriverContext): Promise<string> {
  for (;;) {
    const read = await engine.compose(target, ["exec", "-T", "caddy", "cat", CADDY_ROOT_CERTIFICATE]);
    if (read.code === 0 && read.stdout.includes("BEGIN CERTIFICATE")) return read.stdout;
    const running = await engine.compose(target, ["ps", "--status", "running", "--quiet", "caddy"]);
    if (running.code !== 0 || running.stdout.trim() === "") throw new Error("Caddy is not running, so its local certificate authority cannot be exported. \"fluxiq-cloud status\" and \"docker compose logs caddy\" (in the bundle folder) say why.");
    await context.sleep(1000);
  }
}
