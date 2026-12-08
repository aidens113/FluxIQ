import type { CommandRunner } from "../command/index.ts";
import type { CloudPlan } from "../plan/index.ts";
import type { MailpitRead } from "./inbox-reader.ts";
import { runOneShot } from "./one-shot-container.ts";

const READ_SCRIPT = `
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
try {
  const response = await fetch("http://mailpit:8025" + input.path);
  process.stdout.write(JSON.stringify({ status: response.status, body: await response.text() }));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error.message }));
}
`;

/**
 * Reads Mailpit's API from a one-shot container on the deployment's edge
 * network, where the deployment runs: on a remote host its loopback port is
 * not this machine's, and no port is forwarded for the smoke.
 */
export function mailpitOnEngine(runner: CommandRunner, plan: CloudPlan): MailpitRead {
  return async (path) => {
    const answer = await runOneShot(runner, { project: plan.project, image: plan.coreImage, network: plan.networks.edge, script: READ_SCRIPT, input: { path } }) as { status?: number; body?: string; error?: string };
    if (answer.error !== undefined || answer.status === undefined) return new Error(answer.error ?? "no answer");
    return { status: answer.status, body: answer.body ?? "" };
  };
}
