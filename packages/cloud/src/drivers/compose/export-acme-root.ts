import { CLOUD_PROJECT_LABEL, type CloudPlan } from "../../plan/index.ts";
import type { ComposeTarget, DockerCli } from "../local-docker/index.ts";
import type { DriverContext } from "../types.ts";

/**
 * Runs in a throwaway container on the edge network (Core's image, read-only,
 * no capabilities, Pebble's TLS root volume read-only): reads Pebble's issuing
 * root from its management port, then connects to Caddy by the site's name
 * and answers whether the certificate it serves chains to that root (or to a
 * root an earlier start of Pebble issued, which a kept certificate may still
 * chain to).
 */
const PROBE_SCRIPT = `
import { readFileSync } from "node:fs";
import https from "node:https";
import tls from "node:tls";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const pebbleCa = readFileSync("/pebble/" + input.caFile, "utf8");
const get = (url) => new Promise((resolve, reject) => {
  https.get(url, { ca: pebbleCa }, (response) => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => { text += chunk; });
    response.on("end", () => response.statusCode === 200 ? resolve(text) : reject(new Error("its roots answered " + response.statusCode)));
  }).on("error", reject);
});
let root = null;
let error = null;
let authorized = false;
try { root = await get(input.rootsUrl); } catch (failure) { error = "Pebble: " + failure.message; }
if (root !== null) {
  authorized = await new Promise((resolve) => {
    const socket = tls.connect({ host: "caddy", port: 443, servername: input.site, ca: [root, ...input.previous] }, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", (failure) => {
      error = "Caddy: " + failure.message;
      resolve(false);
    });
  });
}
process.stdout.write(JSON.stringify({ root, authorized, error }));
`;

type Probe = { root: string | null; authorized: boolean; error: string | null };

/**
 * The rehearsal's ACME proof and its root: waits until Caddy serves the
 * site's certificate issued through the Pebble sink, and answers Pebble's
 * issuing roots as one PEM file for clients to pin. Pebble makes a new root on
 * every start, so the roots exported before (`previous`, kept with the data)
 * stay in the file beside the new one. The wait ends when Caddy's certificate
 * verifies, or fails when Caddy or Pebble stopped running; never on a timer.
 * While it waits it says what it last saw, once per change.
 */
export async function exportAcmeRoot(engine: DockerCli, target: ComposeTarget, plan: CloudPlan, sink: NonNullable<CloudPlan["acmeSink"]>, previous: string | null, context: DriverContext): Promise<string> {
  const known = certificates(previous ?? "");
  let said = "";
  for (;;) {
    const stdout = await engine.must([
      "run", "--rm", "--interactive", "--network", plan.networks.edge,
      "--label", `${CLOUD_PROJECT_LABEL}=${plan.project}`, "--label", "com.fluxiq.cloud.role=acme-probe",
      "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
      "--volume", `${sink.certsVolume}:/pebble:ro`, "--entrypoint", "node", plan.coreImage, "--input-type=module", "--eval", PROBE_SCRIPT
    ], "Reading the ACME sink's root", { input: JSON.stringify({ caFile: sink.caRootInVolume, rootsUrl: sink.rootsUrl, site: plan.config.domain, previous: known }) });
    const probe = JSON.parse(stdout) as Probe;
    if (probe.authorized && probe.root !== null) {
      context.log("TLS: Caddy serves the site's certificate, issued by ACME from the Pebble sink.");
      return [...new Set([...known, ...certificates(probe.root)])].join("");
    }
    for (const service of ["caddy", "pebble"]) {
      const running = await engine.compose(target, ["ps", "--status", "running", "--quiet", service]);
      if (running.code !== 0 || running.stdout.trim() === "") throw new Error(`${service} is not running, so the site's certificate cannot be issued by ACME. "fluxiq-cloud status" and "docker compose logs ${service}" (in the bundle folder) say why.`);
    }
    if (probe.error !== said) context.log(`TLS: waiting for Caddy's certificate from the Pebble sink (${probe.error ?? "not issued yet"}).`);
    said = probe.error ?? "";
    await context.sleep(2000);
  }
}

/** The PEM certificate blocks of a file, each ending in a newline. */
function certificates(pem: string): string[] {
  return [...pem.matchAll(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu)].map((match) => `${match[0].replace(/\r\n/gu, "\n")}\n`);
}
