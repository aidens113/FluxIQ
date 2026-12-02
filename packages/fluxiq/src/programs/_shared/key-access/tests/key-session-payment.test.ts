// @fluxiq-test-group real-sql
// A person who acts through an API key's session (a FluxNode run started with an `api-key` credential, t1114 B12)
// pays with their own model key: the runtime's real composition (Identity Access, Secret Keys and its per-use
// authority) releases the key to the run's payer, `key-session:<keyId>:<digest>`, only while the host's real key
// sessions (SQLite store, the SDK's signer) prove that session again. Keys, passwords and ids are synthetic. No
// provider calls; no model-key unlock.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generateKeyPair, loadPrivateKeyText, signProof } from "@fluxiq/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FluxIQHostPaths } from "../../../../framework/index.ts";
import { createKeySessionService, createSQLiteKeyStore, keySessionActorId, type KeySessionService, type KeyStore } from "../../../../platform/keys/index.ts";
import { createGlobalProgramRuntime, type GlobalProgramRuntime } from "../../../index.ts";
import { RuntimeAccessFixture, RUNTIME_KEY_VALUE } from "../../tests/runtime-access-fixture.ts";
import { authenticatedModelKeyPorts } from "../index.ts";

const ORIGIN = "https://app.example.com";
const INSTANCE = "instance-1";
const REFUSED = "Secret key use is not authorized.";

let fixture: RuntimeAccessFixture;
let keysRoot: string;
const open = new Set<GlobalProgramRuntime>();
const stores: KeyStore[] = [];
const clock = { nowMs: Date.now() };

beforeEach(async () => {
  vi.stubEnv("FLUXIQ_PROFILE", "local");
  vi.stubEnv("FLUXIQ_SECRET_KEYS_KEYRING_FILE", "");
  fixture = await RuntimeAccessFixture.create();
  keysRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-key-session-payment-"));
  clock.nowMs = Date.now();
});

afterEach(async () => {
  try {
    for (const runtime of [...open]) await closeRuntime(runtime);
    await Promise.all(stores.splice(0).map((store) => store.close()));
    await fixture.dispose();
    await rm(keysRoot, { recursive: true, force: true });
  } finally {
    vi.unstubAllEnvs();
  }
});

/** Closes a runtime this file booted: its runs and ledger settle, then its stores close. */
async function closeRuntime(runtime: GlobalProgramRuntime): Promise<void> {
  if (!open.delete(runtime)) return;
  runtime.detach();
  try {
    await runtime.settled();
    await runtime.automationStudio.close();
  } finally {
    runtime.secretKeys.close();
  }
}

/** The host's key sessions: real SQLite, eligible only for the people and workspaces `eligible` names. */
function keySessions(eligible: (binding: { userId: string; workspaceId: string }) => boolean): KeySessionService {
  const store = createSQLiteKeyStore({ filePath: path.join(keysRoot, "keys.sqlite") });
  stores.push(store);
  return createKeySessionService({ store, origin: ORIGIN, instanceId: INSTANCE, eligible: async (binding) => eligible(binding), now: () => clock.nowMs });
}

/** The runtime as a host builds it, with its key sessions handed in (`secretKeySessions`) or not. */
function boot(sessions?: KeySessionService): GlobalProgramRuntime {
  const fluxiq = path.join(fixture.root, ".fluxiq");
  const paths = {
    root: fixture.root, fluxiq, config: path.join(fluxiq, "key-session-config.json"), data: path.join(fluxiq, "data"), databases: path.join(fluxiq, "databases"),
    inputs: path.join(fluxiq, "inputs"), outputs: path.join(fluxiq, "outputs"), streams: path.join(fluxiq, "streams"), domains: path.join(fluxiq, "domains"),
    domainPrograms: path.join(fluxiq, "domain-programs"), domainInputs: path.join(fluxiq, "domain-inputs"), domainOutputs: path.join(fluxiq, "domain-outputs")
  } as FluxIQHostPaths;
  const runtime = createGlobalProgramRuntime(paths, { modelProvidersEnabled: false, iam: { profile: "local" }, ...(sessions ? { secretKeySessions: async () => sessions } : {}) });
  open.add(runtime);
  return runtime;
}

/** An SDK key enrolled for a person in a workspace, and one session exchanged for it: the bearer an `api-key` call carries. */
async function keySession(sessions: KeySessionService, binding: { userId: string; workspaceId: string }) {
  const pair = generateKeyPair();
  await sessions.enrollKey({ ...binding, publicKey: pair.publicKeyBase64Url });
  const signer = loadPrivateKeyText(pair.privateKeyPem, "test-only ephemeral key");
  const exchange = async () => {
    const issued = await sessions.exchange(signProof({ key: signer, purpose: "session", audience: `${ORIGIN}#${INSTANCE}`, payload: "{}", now: new Date(clock.nowMs) }));
    // As the panel's mount proves the bearer, then names the run's payer from what it proved.
    const proved = await sessions.authenticate(issued.sessionToken);
    return { token: issued.sessionToken, expiresAt: issued.expiresAt, actorSessionId: keySessionActorId({ keyId: proved.keyId, token: issued.sessionToken }) };
  };
  return { keyId: pair.keyId, exchange };
}

/** The model key released to a payer exactly as a model call's resolution asks for it (the runtime's model-key ports). */
async function release(runtime: GlobalProgramRuntime, keyId: string, userId: string, actorSessionId: string): Promise<string> {
  const ports = authenticatedModelKeyPorts(runtime.secretKeys, runtime.clientGateway);
  const authorization = await ports.createUseAuthorization({ id: keyId, userId, sessionId: actorSessionId, ttlMs: 10_000 });
  try { return (await ports.revealKeyWithAuthorization({ authorizationId: authorization.authorizationId, id: keyId })).value; }
  finally { ports.revokeRevealAuthorization(authorization.authorizationId); }
}

describe("an API key's session pays with its person's own model key", () => {
  it("releases the person's key to their key session, and to no one else's claim on it", async () => {
    const sessions = keySessions(({ workspaceId }) => workspaceId === "workspace-main");
    const runtime = boot(sessions);
    const login = await fixture.signIn(runtime);
    const key = await fixture.createKey(runtime, login);
    const session = await (await keySession(sessions, { userId: login.user.id, workspaceId: "workspace-main" })).exchange();
    expect(session.actorSessionId).not.toContain(session.token.slice(5));

    expect(await release(runtime, key.id, login.user.id, session.actorSessionId)).toBe(RUNTIME_KEY_VALUE);
    // The same session claimed for another person, or a session id that names no session, pays nothing.
    await expect(release(runtime, key.id, "someone-else", session.actorSessionId)).rejects.toThrow(REFUSED);
    await expect(release(runtime, key.id, login.user.id, `key-session:${session.actorSessionId.split(":")[1]}:${"0".repeat(64)}`)).rejects.toThrow(REFUSED);
  });

  it("refuses a revoked session, an expired one, a revoked key and a person no longer eligible", async () => {
    const state = { eligible: true };
    const sessions = keySessions(({ workspaceId }) => state.eligible && workspaceId === "workspace-main");
    const runtime = boot(sessions);
    const login = await fixture.signIn(runtime);
    const key = await fixture.createKey(runtime, login);
    const enrolled = await keySession(sessions, { userId: login.user.id, workspaceId: "workspace-main" });

    const revoked = await enrolled.exchange();
    expect(await release(runtime, key.id, login.user.id, revoked.actorSessionId)).toBe(RUNTIME_KEY_VALUE);
    await sessions.revokeSession(revoked.token);
    await expect(release(runtime, key.id, login.user.id, revoked.actorSessionId)).rejects.toThrow(REFUSED);

    const expiring = await enrolled.exchange();
    clock.nowMs = expiring.expiresAt;
    await expect(release(runtime, key.id, login.user.id, expiring.actorSessionId)).rejects.toThrow(REFUSED);
    clock.nowMs = Date.now();

    const ineligible = await enrolled.exchange();
    state.eligible = false;
    await expect(release(runtime, key.id, login.user.id, ineligible.actorSessionId)).rejects.toThrow(REFUSED);
    state.eligible = true;
    expect(await release(runtime, key.id, login.user.id, ineligible.actorSessionId)).toBe(RUNTIME_KEY_VALUE);

    await sessions.revokeKey(enrolled.keyId);
    await expect(release(runtime, key.id, login.user.id, ineligible.actorSessionId)).rejects.toThrow(REFUSED);
  });

  it("refuses a key session enrolled for another workspace, and every key session on a host that issues none", async () => {
    // The key sessions themselves would accept the other workspace: this runtime's own check refuses it.
    const sessions = keySessions(() => true);
    const runtime = boot(sessions);
    const login = await fixture.signIn(runtime);
    const key = await fixture.createKey(runtime, login);
    const elsewhere = await (await keySession(sessions, { userId: login.user.id, workspaceId: "workspace-other" })).exchange();
    await expect(release(runtime, key.id, login.user.id, elsewhere.actorSessionId)).rejects.toThrow(REFUSED);

    const here = await (await keySession(sessions, { userId: login.user.id, workspaceId: "workspace-main" })).exchange();
    expect(await release(runtime, key.id, login.user.id, here.actorSessionId)).toBe(RUNTIME_KEY_VALUE);
    await closeRuntime(runtime);

    const without = boot();
    await expect(release(without, key.id, login.user.id, here.actorSessionId)).rejects.toThrow(REFUSED);
  });
});
