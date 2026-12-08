import { request } from "node:http";
import type { CloudPlan } from "../../plan/index.ts";

const PATH = "/api/health";

/**
 * Plain http on the published http port answers one redirect to the same path
 * on the public origin, port included: a deployment whose host publishes
 * Caddy's https on 18443 sends `http://<domain>:<http port>/x` to
 * `https://<domain>:18443/x`, never to port 443 (deploy/caddy/Caddyfile.example,
 * the `http://` block). The request goes where the stack is published
 * (`connectHost`) with the deployment's name as its Host. Answers what it saw.
 */
export async function checkHttpsRedirect(plan: Pick<CloudPlan, "connectHost" | "publicOrigin" | "config">): Promise<string> {
  const { domain, ports } = plan.config;
  const answer = await new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
    const sent = request({ host: plan.connectHost, port: ports.http, path: PATH, method: "GET", headers: { host: `${domain}:${ports.http}` } }, (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, location: response.headers.location });
    });
    sent.on("error", reject);
    sent.end();
  });
  const asked = `http://${domain}:${ports.http}${PATH}`;
  if (answer.status < 300 || answer.status > 399 || answer.location === undefined) throw new Error(`GET ${asked} answered ${answer.status} with no redirect.`);
  const expected = new URL(PATH, plan.publicOrigin).href;
  if (new URL(answer.location, asked).href !== expected) throw new Error(`GET ${asked} redirected to ${answer.location}, not ${expected}.`);
  return `${asked} answered ${answer.status} to ${expected}`;
}
