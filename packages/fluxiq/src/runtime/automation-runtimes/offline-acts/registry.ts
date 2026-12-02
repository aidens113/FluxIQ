import type { ClientGatewayTraceStateDomain } from "../../../client-gateway/index.ts";
import type { AutomationStudioOfflineEngineActs } from "./contracts.ts";

const bound = new WeakMap<ClientGatewayTraceStateDomain, AutomationStudioOfflineEngineActs>();

/**
 * A domain's acts in the offline engine, kept beside its half of the state engine
 * (`ClientGatewayTraceStateDomain`), which is what the engine is handed for a Flow's domain. The
 * domain that binds that half binds its acts with it (an environment does, in `registerEnvironment`);
 * the engine reads them by the same half. Static, as the trial collaborators are, so neither the
 * service nor the node runtime needs a new member.
 */
export const AutomationStudioOfflineEngineActsRegistry = Object.freeze({
  /** Binds `acts` to `domain`; a domain binds its acts once. */
  bind(domain: ClientGatewayTraceStateDomain, acts: AutomationStudioOfflineEngineActs): void {
    const held = bound.get(domain);
    if (held !== undefined && held !== acts) throw new Error("offline_engine.acts_already_bound: this half of the state engine already has its acts.");
    bound.set(domain, acts);
  },
  /** The acts bound to `domain`, or nothing for a domain whose acts need none. */
  of(domain: ClientGatewayTraceStateDomain): AutomationStudioOfflineEngineActs | undefined {
    return bound.get(domain);
  }
});
