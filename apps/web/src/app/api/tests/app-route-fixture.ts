// Test support for the app route IAM tests (t803-H2): a FluxIQ whose program
// API is a real `GlobalProgramApiRegistry` the test builds, and whose other
// collaborators answer success, so a route's status says only how it was
// decided. People sign in by cookie; paired clients carry a token approved by
// one of them. No live server, no storage, and no token or cookie is printed.
// The accounts and activity routes also reach the platform services and the
// IAM audit, which answer here as one workspace holding one pending invitee,
// so an allowed call runs to its end and a refused one never reaches them.

import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import type { GlobalProgramApiRegistry } from "fluxiq";
import type { ConnectAuthorizeRequest } from "fluxiq/platform/profile";
import { FLUXIQ_SESSION_COOKIE } from "../../../lib/session-cookie";

const ADMIN_PERMISSIONS = ["programs.read", "programs.write", "flows.write", "runtime.control", "identity.manage", "data.manage", "secrets.manage"];

/** The people: today's admin and viewer, and two hosted users. */
export const PEOPLE = {
  admin: { id: "user-admin", roleId: "admin" },
  viewer: { id: "user-viewer", roleId: "viewer" },
  alice: { id: "alice", roleId: "user" },
  bob: { id: "bob", roleId: "user" }
} as const;

export type Person = keyof typeof PEOPLE;

/** The one workspace, and the person every accounts change acts on: invited, never signed in. */
export const FIXTURE_WORKSPACE = "workspace-main";
export const INVITEE = { id: "user-invitee", roleId: "viewer" } as const;

const ROLES = [
  { id: "admin", permissions: ADMIN_PERMISSIONS },
  { id: "viewer", permissions: ["programs.read"] },
  // Every permission, so a hosted user's refusal is the policies', never a missing permission.
  { id: "user", permissions: ADMIN_PERMISSIONS }
];

/** Who calls: a person's cookie, or a paired client's token approved by that person. */
export type RouteCaller = { kind: "cookie" | "token"; person: Person };

const SHA = "a".repeat(64);

export const fixture: { registry: GlobalProgramApiRegistry | null; cookie: string | undefined; cookieName: string; tenancy: "single" | "multi" } = { registry: null, cookie: undefined, cookieName: FLUXIQ_SESSION_COOKIE, tenancy: "single" };

function role(roleId: string) {
  const found = ROLES.find((item) => item.id === roleId);
  if (!found) throw new Error(`fixture role ${roleId} is missing`);
  return found;
}

function personOf(prefix: string, value: string | null | undefined): (typeof PEOPLE)[Person] | null {
  if (!value?.startsWith(prefix)) return null;
  const name = value.slice(prefix.length);
  return Object.hasOwn(PEOPLE, name) ? PEOPLE[name as Person] : null;
}

const fluxiq = {
  programs: {
    secretKeys: { credentialUnlocks: { presentPanelSession: async () => undefined } },
    get api() {
      if (!fixture.registry) throw new Error("fixture registry is not set");
      return fixture.registry;
    },
    identityAccess: {
      validateSession: async (sessionId: string | undefined) => {
        const person = personOf("cookie-", sessionId);
        return person && sessionId ? { session: { id: sessionId, userId: person.id, expiresAtMs: Date.now() + 60_000 }, user: { id: person.id }, role: role(person.roleId) } : null;
      },
      snapshot: async () => ({
        users: [...Object.values(PEOPLE), INVITEE].map((person) => ({ ...person, displayName: person.id, username: person.id, enabled: true })),
        roles: ROLES,
        sessions: Object.entries(PEOPLE).map(([name, person]) => ({ id: createHash("sha256").update(`cookie-${name}`).digest("hex"), userId: person.id, expiresAtMs: Date.now() + 60_000 }))
      }),
      // Every re-proof passes, so an accounts change is decided by IAM alone.
      authorizeSessionCredentials: async () => undefined
    },
    clientGateway: {
      ready: async () => undefined,
      changes: { subscribe: () => () => undefined, version: () => 0 },
      access: { forgetByCredential: async () => true },
      authorizeToken: async (token: string) => {
        const person = personOf("token-", token);
        return person ? { sessionId: `gateway-${person.id}`, clientId: `client-${person.id}`, clientType: "extension", trustedClientId: `trusted-${person.id}`, operatorUserId: person.id, projectId: null, metadata: { domainId: "web-automation" } } : null;
      },
      snapshot: () => ({
        enabled: true, pairings: [], auditLog: [],
        sessions: Object.values(PEOPLE).map(person => ({ sessionId: `gateway-${person.id}`, clientId: `client-${person.id}`, clientType: "extension", trustedClientId: `trusted-${person.id}`, operatorUserId: person.id, capabilities: [], name: "Fixture client", connectedAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-01T00:00:00.000Z", status: "ready", projectId: null, activeRecordingId: null, metadata: { domainId: "web-automation" } })),
        trustedClients: Object.values(PEOPLE).map(person => ({ trustedClientId: `trusted-${person.id}`, clientId: `client-${person.id}`, clientType: "extension", approvedByUserId: person.id, status: "active", domainId: "web-automation" }))
      }),
      approvePairing: async () => ({ sessionId: "gateway-paired", status: "ready" }),
      dismissPairing: () => true,
      receiveTraceArtifact: () => ({ status: "accepted", traces: 1 })
    },
    automationStudio: {
      conversations: { signals: { subscribe: () => () => undefined, version: () => 0 } },
      listRecordingSummaries: async () => ({ items: [], page: 1, pageSize: 10, total: 0 }),
      assertProjectDomainAccess: async () => undefined,
      getFlow: async (projectId: string, flowId: string) => ({ projectId, flowId }),
      readProjectObjectAsset: async () => ({ content: new Uint8Array([1]), mediaType: "image/png", size: 1, sha256: SHA }),
      writeProjectObjectAsset: async () => ({ sha256: SHA, contentRef: `object:${SHA}` }),
      runDatasets: {
        streamRunDataset: async () => ({
          format: "csv",
          fileName: "rows.csv",
          contentType: "text/csv; charset=utf-8",
          [Symbol.asyncIterator]: async function* () { yield "Title\r\n"; }
        })
      }
    },
    fluxNodes: {
      register: async () => ({ ok: true, value: { name: "notes.today", specHash: SHA, flowPath: "notes/today", created: true } }),
      start: async () => ({ ok: true, value: { runId: "run_1", name: "notes.today", state: "running", startedAt: 1, eventsPath: "/api/fluxnode/v1/runs/run_1/events", cost: { calls: 0, tokens: 0, usd: 0 } } }),
      list: async () => ({ ok: true, value: { runs: [] } }),
      get: async () => ({ ok: true, value: { runId: "run_1", name: "notes.today", state: "running", startedAt: 1, eventsPath: "/api/fluxnode/v1/runs/run_1/events", cost: { calls: 0, tokens: 0, usd: 0 } } }),
      events: async () => ({ ok: true, value: (async function* () {})() }),
      answer: async () => ({ ok: true, value: { accepted: true } }),
      stop: async () => ({ ok: true, value: { runId: "run_1", name: "notes.today", state: "stopped", startedAt: 1, eventsPath: "/api/fluxnode/v1/runs/run_1/events", cost: { calls: 0, tokens: 0, usd: 0 } } }),
      control: async () => ({ ok: true, value: { runId: "run_1", name: "notes.today", state: "running", startedAt: 1, eventsPath: "/api/fluxnode/v1/runs/run_1/events", cost: { calls: 0, tokens: 0, usd: 0 } } }),
      evidence: async () => ({ ok: true, value: { runId: "run_1", events: [] } }),
      exportFlow: async () => ({ ok: true, value: { format: "fluxiq.fluxnode-flow", formatVersion: 1, name: "notes.today", specHash: SHA, flowId: "flow-1", flowPath: "notes/today", flowVersion: 1, pinned: false, exportedAt: 1, flow: {} } }),
      exportFlowById: async () => ({ ok: true, value: { format: "fluxiq.fluxnode-flow", formatVersion: 1, name: "notes.today", specHash: SHA, flowId: "flow-1", flowPath: "notes/today", flowVersion: 1, pinned: false, exportedAt: 1, flow: {} } }),
      importFlow: async () => ({ ok: true, value: { name: "notes.today", specHash: SHA, projectId: "project-1", flowId: "flow-1", flowPath: "notes/today", stepsDigest: SHA, created: true } }),
      startRecording: async () => ({ ok: true, value: { recordingId: "rec-1", projectId: "project-1", description: "Step 1", status: "recording", clientId: "client-1", sessionId: "session-1", startedAt: 1, updatedAt: 1, eventCount: 0, noteCount: 0 } }),
      stopRecording: async () => ({ ok: true, value: { recordingId: "rec-1", projectId: "project-1", status: "completed", clientId: "client-1", sessionId: "session-1", startedAt: 1, endedAt: 2, updatedAt: 2, eventCount: 0, noteCount: 0 } }),
      describeRecording: async () => ({ ok: true, value: { recordingId: "rec-1", projectId: "project-1", name: "Checkout", description: "Updated", status: "completed", startedAt: 1, endedAt: 2, updatedAt: 3, eventCount: 0, noteCount: 0 } }),
      listRecordings: async () => ({ ok: true, value: { recordings: [], total: 0, limit: 50, offset: 0 } }),
      deleteRecordings: async () => ({ ok: true, value: { deletedRecordingIds: ["rec-1"], deletedProposalIds: [] } })
    },
    offlineSettings: {
      workspace: async () => ({}),
      project: async () => ({}),
      setWorkspace: async (values: unknown) => values,
      setProject: async (_projectId: string, values: unknown) => values,
      resolvedFor: async () => ({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } })
    },
    settings: {
      server: () => ({}),
      workspace: async () => ({}),
      project: async () => ({}),
      setWorkspace: async (values: unknown) => values,
      setProject: async (_projectId: string, values: unknown) => values,
      resolvedFor: async () => ({})
    }
  },
  paths: {},
  inspectStorage: () => ({}),
  domains: { summaries: () => [] },
  setup: async () => ({}),
  migrateStorage: async () => ({}),
  rollbackStorageMigration: async () => ({}),
  ioSnapshot: () => ({}),
  validateDomainIo: () => [],
  validateIoRequirements: () => [],
  programDirectory: () => ({ scope: {}, domains: [], domain: null, programs: [] })
};

const workspaces = {
  get tenancy() { return fixture.tenancy; },
  get primaryWorkspaceId() { return fixture.tenancy === "multi" ? "platform-root" : FIXTURE_WORKSPACE; },
  primary: () => ({ fluxiq }),
  get: (workspaceId: string) => workspaceId === FIXTURE_WORKSPACE || workspaceId === (fixture.tenancy === "multi" ? "platform-root" : FIXTURE_WORKSPACE) ? { workspaceId, fluxiq } : undefined,
  acquire: async (workspaceId: string) => ({ workspaceId, fluxiq, release: () => undefined })
};

/** The `lib/fluxiq` module the routes import. */
export function fluxiqModuleMock() {
  return {
    getFluxIQ: () => fluxiq,
    getFluxIQAfterReload: async () => fluxiq,
    getFluxIQWorkspaces: () => workspaces,
    getFluxIQWebRuntimeStatus: () => ({ automationStudio: { activeProjectId: "project-active" } }),
    isCurrentFluxIQPrimary: (instance: unknown) => instance === fluxiq,
    getWorkspaceWebPresentation: (workspaceId: string, instance: unknown) => {
      if (instance !== fluxiq || !workspaces.get(workspaceId)) throw new Error("Unexpected presentation fixture instance");
      return {
        context: () => ({ activeProjectId: "project-active", activeFlowId: null }),
        beginContextWrite: () => ({ commit: () => undefined }),
        present: () => ({ workspaceId, automationStudio: { activeProjectId: "project-active", activeFlowId: null } })
      };
    },
    reloadFluxIQWebInstance: async () => fluxiq
  };
}

/** The `next/headers` module: the cookie is the caller's. */
export function nextHeadersMock() {
  return { cookies: async () => ({ get: (name: string) => (fixture.cookie === undefined || name !== fixture.cookieName ? undefined : { value: fixture.cookie }) }) };
}

/** A request from `caller`: its cookie is set on the fixture, its token sent as a bearer header. */
export function routeRequest(caller: RouteCaller, path: string, init: { method?: string; json?: unknown; bytes?: Uint8Array<ArrayBuffer>; mediaType?: string; headers?: Record<string, string> } = {}): NextRequest {
  fixture.cookie = caller.kind === "cookie" ? `cookie-${caller.person}` : undefined;
  fixture.cookieName = FLUXIQ_SESSION_COOKIE;
  const headers: Record<string, string> = { ...(init.headers ?? {}), ...(caller.kind === "token" ? { authorization: `Bearer token-${caller.person}` } : {}) };
  if (fixture.cookie !== undefined) headers.cookie = `${FLUXIQ_SESSION_COOKIE}=${fixture.cookie}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  if (init.bytes !== undefined) {
    headers["content-type"] = init.mediaType ?? "image/png";
    headers["content-length"] = String(init.bytes.byteLength);
  }
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes;
  return new NextRequest(`http://127.0.0.1${path}`, { method: init.method ?? "GET", headers, ...(body === undefined ? {} : { body }) });
}

/** The digest every asset fixture uses. */
export const FIXTURE_SHA = SHA;

/** What a route did with the call: refused it unauthenticated, refused it forbidden, or let it through. */
export async function outcome(response: Response): Promise<{ outcome: "unauthenticated" | "forbidden" | "allowed" | "unavailable"; error?: string }> {
  // These parity assertions inspect status, not streamed data. Retire any
  // unconsumed body so a lazy route can release its held workspace lease.
  if (response.status !== 403) await response.body?.cancel();
  if (response.status >= 500) throw new Error(`Route fixture failed with HTTP ${response.status}`);
  if (response.status === 401) return { outcome: "unauthenticated" };
  if (response.status === 403) {
    const body = (await response.json()) as { error?: string | { message?: string } };
    const error = typeof body.error === "string" ? body.error : body.error?.message;
    return { outcome: "forbidden", ...(error === undefined ? {} : { error }) };
  }
  if (response.status === 404) return { outcome: "unavailable" };
  return { outcome: "allowed" };
}

const invitee = { userId: INVITEE.id, email: "invitee@example.test", displayName: "Invitee", status: "active", emailVerifiedAtMs: null, lastSignInAtMs: null, createdAtMs: 0 };
const inviteeMembership = { workspaceId: FIXTURE_WORKSPACE, userId: INVITEE.id, status: "active", policies: ["FluxIQReadOnlyAccess"], createdAtMs: 0 };

const platformServices = {
  store: {
    getAccount: async (userId: string) => userId === INVITEE.id ? invitee : Object.values(PEOPLE).some(person => person.id === userId) ? { userId, email: `${userId}@example.test`, displayName: userId, status: "active", deletion: null, emailVerifiedAtMs: 1 } : null,
    getMembership: async (workspaceId: string, userId: string) => (workspaceId === FIXTURE_WORKSPACE && userId === INVITEE.id ? inviteeMembership : null),
    getWorkspace: async () => ({ workspaceId: FIXTURE_WORKSPACE, kind: "single" }),
    listMembershipsOfWorkspace: async () => [inviteeMembership],
    listMembershipsOfUser: async (userId: string) => Object.values(PEOPLE).some(person => person.id === userId) ? [{ userId, workspaceId: FIXTURE_WORKSPACE, status: "active", createdAtMs: 0 }] : []
  },
  // Every operation succeeds; an invite creates the invitee.
  provisioning: { run: async () => ({ ok: true, result: { status: "created", userId: INVITEE.id } }) }
};

/** The `server/provisioning-listener` module the accounts and activity routes load once a call is allowed. */
export function provisioningListenerMock() {
  return { getPlatformServices: async () => platformServices, platformReadStoreFor: async (primary: unknown) => {
    if (primary !== fluxiq) throw new Error("Unexpected account fixture instance");
    return platformServices.store;
  }, platformIamAuditReaderFor: async (primary: unknown) => {
    if (primary !== fluxiq) throw new Error("Unexpected audit fixture instance");
    return { read: async () => [] };
  } };
}

/** The activity route's audit reader: an empty audit. */
export function platformAuditReaderMock() {
  return { platformAuditReader: async () => ({ read: async () => [] }) };
}

/** Only persistence/code issuance is stubbed; key/consent identity and IAM handlers run unchanged. */
export function keySessionServiceMock() {
  return { getKeySessionService: async () => ({
    listKeys: async () => [{ keyId: "fixture-key" }],
    enrollKey: async () => ({ keyId: "fixture-enrolled-key" }),
    revokeKey: async () => undefined
  }) };
}

export function connectServiceMock() {
  return { getConnectService: async () => ({ authorize: async (request: ConnectAuthorizeRequest) => ({
    ok: true,
    authorization: { code: "c".repeat(43), redirectUri: request.redirect_uri, state: request.state, expiresAt: Date.now() + 60_000 }
  }) }) };
}
