// @fluxiq-test-group real-sql
// A person names as a FluxNode's home only a project the panel's own decision lets them read, decided through the
// real program registry of a real runtime: under the `service` profile each member reads what they own; under `local`
// the decision is the permission alone, as it is for the panel.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { FluxIQHostPaths } from "../../../../framework/index.ts";
import type { FluxNodePersonCaller } from "../../../../framework/automation-service/service/fluxnode/index.ts";
import type { IamPolicy, IamPolicySource } from "../../../../platform/iam/index.ts";
import { IAM_USER_ACCESS } from "../../../../platform/iam/predefined/index.ts";
import { createGlobalProgramRuntime, type GlobalProgramRuntime } from "../../../index.ts";
import type { ProgramApiActor } from "../../api.ts";
import { fluxNodeProjectAccess } from "../index.ts";

const DOMAIN = "example";
const PERMISSIONS = ["programs.read", "programs.write", "runtime.control", "flows.write"] as ProgramApiActor["permissions"];
const PEOPLE = ["user.ana", "user.bo"] as const;

function pathsAt(root: string): FluxIQHostPaths {
  const fluxiq = path.join(root, ".fluxiq");
  const at = (name: string) => path.join(fluxiq, name);
  return {
    root, fluxiq, config: at("fluxiq.json"), data: at("data"), databases: at("databases"), inputs: at("inputs"), outputs: at("outputs"),
    streams: at("streams"), domains: at("domains"), domainPrograms: at("domain-programs"), domainInputs: at("domain-inputs"),
    domainOutputs: at("domain-outputs"), domainConfigs: at("domain-configs"), domainData: at("domain-data"), domainDatabases: at("domain-databases"),
    recordings: at("recordings"), policies: at("policies"), logs: at("logs"), temp: at("temp"),
  };
}

const person = (actorUserId: string, via: FluxNodePersonCaller["via"] = "panel_session"): FluxNodePersonCaller => ({ principal: "person", policy: "FluxNodeRunner", via, actorUserId, actorSessionId: `session.${actorUserId}` });
const asActor = (userId: string): ProgramApiActor => ({ userId, sessionId: `panel:${userId}`, roleId: "viewer", permissions: PERMISSIONS, channel: "panel" });

describe("a FluxNode's home project is decided by the panel's own project access", () => {
  let root = "";
  let runtime: GlobalProgramRuntime | undefined;
  const policies: { identity: IamPolicy[]; failing: boolean } = { identity: [IAM_USER_ACCESS], failing: false };
  const source: IamPolicySource = {
    resolvePolicySet: async () => {
      if (policies.failing) throw new Error("policy store unavailable");
      return { identity: policies.identity, guardrails: [], sessions: [], boundary: null };
    },
    getRole: async () => null
  };

  afterEach(async () => {
    runtime?.detach();
    await runtime?.automationStudio.close();
    runtime?.secretKeys.close();
    runtime = undefined;
    policies.identity = [IAM_USER_ACCESS];
    policies.failing = false;
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  /** A runtime whose two members each own one project. */
  const workspace = async (profile: "service" | "local") => {
    root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-fluxnode-project-access-"));
    const live = createGlobalProgramRuntime(pathsAt(root), { modelProvidersEnabled: false, iam: profile === "service" ? { profile, source } : { profile } });
    runtime = live;
    const projects: Record<string, string> = {};
    for (const id of PEOPLE) {
      await live.identityAccess.upsertUser({ id, username: id.slice(5), displayName: id, roleId: "viewer" });
      const made = await live.api.call({ programId: "automation-studio", endpoint: "create-project", scope: { domainId: DOMAIN }, actor: asActor(id), payload: { name: `${id}'s work` } }) as { ok: boolean; error?: string; payload?: { project?: { id: string } } };
      expect(made.ok, made.error).toBe(true);
      projects[id] = made.payload?.project?.id ?? "";
    }
    const access = fluxNodeProjectAccess({ api: live.api, identity: async () => live.identityAccess });
    return { live, projects, access, ana: projects["user.ana"]!, bo: projects["user.bo"]! };
  };

  it("on the service profile allows a member their own project and refuses another member's", async () => {
    const { access, ana, bo } = await workspace("service");
    expect(await access(person("user.ana"), ana)).toBe(true);
    expect(await access(person("user.ana"), bo)).toBe(false);
    expect(await access(person("user.bo"), bo)).toBe(true);
    expect(await access(person("user.bo"), ana)).toBe(false);
    // A paired client acts as the person does, with only what a paired client may use.
    expect(await access(person("user.ana", "paired_client"), ana)).toBe(true);
    expect(await access(person("user.ana", "paired_client"), bo)).toBe(false);
  });

  it("refuses a person the directory does not know or has disabled", async () => {
    const { live, access, ana } = await workspace("service");
    expect(await access(person("user.nobody"), ana)).toBe(false);
    await live.identityAccess.upsertUser({ id: "user.ana", username: "ana", displayName: "user.ana", roleId: "viewer", enabled: false });
    expect(await access(person("user.ana"), ana)).toBe(false);
  });

  it("rejects, never allows, when the decision cannot be made", async () => {
    const { access, ana } = await workspace("service");
    policies.failing = true;
    await expect(access(person("user.ana"), ana)).rejects.toThrow("project access undecided");
    policies.failing = false;
    policies.identity = [];
    expect(await access(person("user.ana"), ana)).toBe(false);
  });

  it("on the local profile decides by permission alone, as the panel does: any member reads any project", async () => {
    const { access, ana, bo } = await workspace("local");
    expect(await access(person("user.ana"), bo)).toBe(true);
    expect(await access(person("user.bo"), ana)).toBe(true);
    expect(await access(person("user.nobody"), ana)).toBe(false);
  });

  it("is what the runtime's FluxNode service checks: a run naming another member's home is refused, their own is accepted", async () => {
    const { live, ana, bo } = await workspace("service");
    const start = (home: string) => live.fluxNodes.start(person("user.ana"), { name: "notes.today", context: { home: { projectId: home } } });
    expect(await start(bo)).toEqual({ ok: false, refusal: expect.objectContaining({ code: "invalid_request", message: expect.stringContaining("No project you may use") }) });
    // Their own home passes the home check; the run goes on to the next check, which finds no FluxNode of that name.
    expect(await start(ana)).toEqual({ ok: false, refusal: expect.objectContaining({ code: "unknown_fluxnode" }) });
  });
});
