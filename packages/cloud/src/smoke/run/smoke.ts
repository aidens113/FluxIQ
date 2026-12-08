import type { DriverContext, PlatformDriver } from "../../drivers/index.ts";
import type { CloudPlan } from "../../plan/index.ts";
import { runSelfHostedSmoke } from "./self-hosted-smoke.ts";
import { runServiceSmoke } from "./service-smoke.ts";
import type { SmokeStep } from "../smoke-step.ts";

/**
 * The end-to-end check of a local rehearsal, by the deployment's mode: a
 * hosted service (its profile in discovery, the http redirect, accounts
 * through the provisioning listener, mail, isolation, billing webhook,
 * restart, teardown) or a self-hosted server (health, its profile in
 * discovery, the http redirect, no billing, restart, teardown). Its docker commands (one-shot containers, what a check reads)
 * run on the deployment's engine, this machine's or the remote host's.
 * Answers each check and what it observed, or throws on the first failure.
 */
export function runSmoke(plan: CloudPlan, driver: PlatformDriver, context: DriverContext): Promise<SmokeStep[]> {
  const onEngine: DriverContext = { ...context, runner: driver.engine };
  return plan.config.mode === "self-hosted" ? runSelfHostedSmoke(plan, driver, onEngine) : runServiceSmoke(plan, driver, onEngine);
}
