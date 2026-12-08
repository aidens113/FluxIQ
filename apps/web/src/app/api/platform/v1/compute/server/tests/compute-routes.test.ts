import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppRouteIamContract } from "../../../../../../../lib/app-route-iam";
import { installComputeService } from "../../../../../../../server/compute";
import { GET as listCloudAccounts, POST as connectAccount } from "../../cloud-accounts/route";
import { DELETE as deleteAccount } from "../../cloud-accounts/[cloudAccountId]/route";
import { GET as machineTypes } from "../../cloud-accounts/[cloudAccountId]/machine-types/route";
import { GET as demand } from "../../demand/route";
import { GET as listTokens, POST as createToken } from "../../enrolment-tokens/route";
import { DELETE as removeHost } from "../../hosts/[hostId]/route";
import { GET as hostActivity } from "../../hosts/[hostId]/activity/route";
import { POST as drain } from "../../hosts/[hostId]/drain/route";
import { POST as confirm } from "../../hosts/[hostId]/confirm/route";
import { GET as listHosts } from "../../hosts/route";
import { DELETE as deletePool } from "../../pools/[poolId]/route";
import { GET as listPools, PUT as savePool } from "../../pools/route";
import { fakeComputeService } from "./fake-compute-service";

const decided: AppRouteIamContract[] = [];
let session: "ok" | "none" = "ok";

vi.mock("../../../../../../../lib/workspaces", () => ({
  workspaceRouteContext: async (_request: Request, contract: AppRouteIamContract) => {
    decided.push(contract);
    if (session === "none") return { ok: false, status: 401, error: "Authentication required" };
    return { ok: true, context: { workspaceId: "ws-1", binding: { channel: "panel", userId: "person-1" }, revalidate: async () => ({ ok: true }), current: () => true, release: () => undefined } };
  }
}));

const ORIGIN = "https://panel.example.test";
let fake: ReturnType<typeof fakeComputeService>;
beforeEach(() => {
  fake = fakeComputeService();
  installComputeService(fake.service);
  decided.length = 0;
  session = "ok";
});
afterEach(() => {
  installComputeService(null);
  vi.restoreAllMocks();
});

const KEY = "op-0123456789";
function request(method: string, path: string, options: { body?: unknown; key?: string | null; headers?: Record<string, string> } = {}): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.key !== null && method !== "GET") headers["idempotency-key"] = options.key ?? KEY;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
}
const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
async function read(response: Response): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) as Record<string, unknown>, text };
}
const NO_SECRET = /SECRET|ONE-TIME|publicKey|credentialCounter|sealedAccessKey|digest/u;

const POOL = { name: "Cloud", kind: "provisioned", machines: { provider: "aws", cloudAccountId: "acct-1", region: "us-east-1", machineType: "m5.large", diskBytes: 50e9, whenUnneeded: "stop" }, min: 0, max: 3, headroom: 1, quietPeriodMinutes: 10, tenancy: "shared", hostReserve: { memoryBytes: 1e9, cpus: 1, diskBytes: 5e9 } };

describe("a server with no compute", () => {
  it("answers 404 to every management route before deciding anything", async () => {
    installComputeService(null);
    const answer = await read(await listHosts(request("GET", "/api/platform/v1/compute/hosts")));
    expect(answer.status).toBe(404);
    expect(answer.body.code).toBe("compute.disabled");
    expect(decided).toHaveLength(0);
  });
});

describe("who may call", () => {
  it("refuses a request with no sign-in as the shared route context decides, and calls nothing", async () => {
    session = "none";
    const answer = await read(await listHosts(request("GET", "/api/platform/v1/compute/hosts")));
    expect(answer.status).toBe(401);
    expect(fake.calls).toHaveLength(0);
  });

  it("refuses a request carrying an API key even with a cookie, and never falls back to the cookie (I-AUTH-PRECEDENCE)", async () => {
    const answer = await read(await listHosts(request("GET", "/api/platform/v1/compute/hosts", { headers: { authorization: "Bearer fx_key_0123456789", cookie: "fluxiq_session=abc" } })));
    expect(answer.status).toBe(403);
    expect(answer.body.code).toBe("compute.key_not_accepted");
    expect(decided).toHaveLength(0);
    expect(fake.calls).toHaveLength(0);
  });

  it("acts on the install's compute for the session's own person, never one the request names", async () => {
    await listHosts(request("GET", "/api/platform/v1/compute/hosts?workspaceId=ws-other"));
    expect(fake.calls[0]).toEqual({ method: "listHosts", args: [{ kind: "install" }] });
    await createToken(request("POST", "/api/platform/v1/compute/enrolment-tokens", { body: { poolId: "pool-a", createdBy: "forged" } }));
    expect(fake.calls[1]?.args[1]).toMatchObject({ poolId: "pool-a", createdBy: "person-1", operationId: KEY });
  });
});

describe("idempotency", () => {
  it("refuses a mutation without a usable Idempotency-Key", async () => {
    for (const key of [null, "short", "has spaces in it", "x".repeat(200)]) {
      const answer = await read(await drain(request("POST", "/api/platform/v1/compute/hosts/host-1/drain", { body: { draining: true }, key }), params({ hostId: "host-1" })));
      expect([key, answer.status, answer.body.code]).toEqual([key, 400, "compute.operation_required"]);
    }
    expect(fake.calls).toHaveLength(0);
  });

  it("passes the key through as the operation id, so repeating it answers the first result", async () => {
    const first = await read(await createToken(request("POST", "/api/platform/v1/compute/enrolment-tokens", { body: { poolId: "pool-a" } })));
    const second = await read(await createToken(request("POST", "/api/platform/v1/compute/enrolment-tokens", { body: { poolId: "pool-a" } })));
    expect(second.body).toEqual(first.body);
    expect(fake.calls.map((call) => (call.args[1] as { operationId: string }).operationId)).toEqual([KEY, KEY]);
    const another = await read(await drain(request("POST", "/api/platform/v1/compute/hosts/host-1/drain", { body: { draining: true } }), params({ hostId: "host-1" })));
    expect(another.status).toBe(200);
  });

  it("needs no key to read", async () => {
    expect((await listHosts(request("GET", "/api/platform/v1/compute/hosts"))).status).toBe(200);
  });
});

describe("no answer carries a secret", () => {
  it("strips key material from hosts however the service built them, and from accounts and tokens", async () => {
    for (const response of [
      await listHosts(request("GET", "/api/platform/v1/compute/hosts")),
      await drain(request("POST", "/api/platform/v1/compute/hosts/host-1/drain", { body: { draining: true } }), params({ hostId: "host-1" })),
      await confirm(request("POST", "/api/platform/v1/compute/hosts/host-1/confirm", { body: { memoryBytes: 1e9, cpus: 2, diskBytes: 1e10 } }), params({ hostId: "host-1" })),
      await listCloudAccounts(request("GET", "/api/platform/v1/compute/cloud-accounts")),
      await listTokens(request("GET", "/api/platform/v1/compute/enrolment-tokens"))
    ]) {
      const answer = await read(response);
      expect([answer.status, answer.text.match(NO_SECRET)]).toEqual([200, null]);
    }
    const hosts = await read(await listHosts(request("GET", "/api/platform/v1/compute/hosts")));
    expect((hosts.body.hosts as Array<Record<string, unknown>>)[0]).toMatchObject({ hostId: "host-1", poolName: "Office", connection: "online" });
    const accounts = await read(await listCloudAccounts(request("GET", "/api/platform/v1/compute/cloud-accounts")));
    expect((accounts.body.accounts as Array<Record<string, unknown>>)[0]).toMatchObject({ cloudAccountId: "acct-1", hasAccessKey: true });
  });

  it("shows a new token once, with commands that do not contain it, and nothing else the service returned", async () => {
    const made = await read(await createToken(request("POST", "/api/platform/v1/compute/enrolment-tokens", { body: { poolId: "pool-a", uses: 5, expiresInMinutes: 30 } })));
    expect(made.status).toBe(200);
    expect(Object.keys(made.body).sort()).toEqual(["command", "dockerCommand", "expiresAtMs", "ok", "token", "tokenId", "usesLeft"]);
    expect(made.body.token).toBe("ONE-TIME-TOKEN");
    expect(String(made.body.command) + String(made.body.dockerCommand)).not.toContain("ONE-TIME-TOKEN");
    expect(made.text).not.toContain("SECRET-DIGEST");
    const listed = await read(await listTokens(request("GET", "/api/platform/v1/compute/enrolment-tokens")));
    expect(listed.text).not.toContain("ONE-TIME-TOKEN");
  });

  it("takes a pasted access key, hands it to the service and never shows it again, in an answer or the log", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answer = await read(await connectAccount(request("POST", "/api/platform/v1/compute/cloud-accounts", { body: { provider: "aws", name: "Own", method: "access-key", accessKey: { id: "AKIA-ID-1", secret: "PASTED-SECRET-VALUE" } } })));
    expect(answer.status).toBe(201);
    expect(answer.body).toEqual({ ok: true, cloudAccountId: "acct-2", externalId: "ext-2", templateUrl: expect.stringContaining("template") });
    expect(answer.text).not.toMatch(/PASTED-SECRET-VALUE|AKIA-ID-1/u);
    expect(fake.calls[0]?.args[2]).toEqual({ id: "AKIA-ID-1", secret: "PASTED-SECRET-VALUE" });
    expect(logged).not.toHaveBeenCalled();
  });

  it("does not leak the text of an unexpected failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.service.listHosts = async () => { throw new Error("connect failed password=hunter2 key=SECRET-KEY"); };
    const answer = await read(await listHosts(request("GET", "/api/platform/v1/compute/hosts")));
    expect(answer.status).toBe(503);
    expect(answer.text).not.toMatch(/hunter2|SECRET-KEY/u);
    expect(String(logged.mock.calls)).not.toMatch(/hunter2|SECRET-KEY/u);
  });
});

describe("refusals", () => {
  it("answers the service's refusals in its own words with a stable code", async () => {
    const gone = await read(await removeHost(request("DELETE", "/api/platform/v1/compute/hosts/ghost"), params({ hostId: "ghost" })));
    expect([gone.status, gone.body.code, gone.body.error]).toEqual([404, "compute.not_found", "No such compute host."]);
    const busy = await read(await deleteAccount(request("DELETE", "/api/platform/v1/compute/cloud-accounts/acct-busy"), params({ cloudAccountId: "acct-busy" })));
    expect([busy.status, busy.body.code]).toEqual([409, "compute.account_in_use"]);
  });

  it("refuses bodies and ids that do not say what is needed, before calling the service", async () => {
    const cases: Array<[string, Response]> = [
      ["drain without draining", await drain(request("POST", "/api/platform/v1/compute/hosts/h/drain", { body: {} }), params({ hostId: "h" }))],
      ["drain with a bad id", await drain(request("POST", "/api/platform/v1/compute/hosts/x/drain", { body: { draining: true } }), params({ hostId: "../x" }))],
      ["confirm with zero cpus", await confirm(request("POST", "/api/platform/v1/compute/hosts/h/confirm", { body: { memoryBytes: 1, cpus: 0, diskBytes: 1 } }), params({ hostId: "h" }))],
      ["token with no pool", await createToken(request("POST", "/api/platform/v1/compute/enrolment-tokens", { body: {} }))],
      ["token with huge uses", await createToken(request("POST", "/api/platform/v1/compute/enrolment-tokens", { body: { poolId: "p", uses: 1e9 } }))],
      ["account with the fake provider", await connectAccount(request("POST", "/api/platform/v1/compute/cloud-accounts", { body: { provider: "fake", name: "x", method: "role" } }))],
      ["a key sent with the role method", await connectAccount(request("POST", "/api/platform/v1/compute/cloud-accounts", { body: { provider: "aws", name: "x", method: "role", accessKey: { id: "a", secret: "b" } } }))],
      ["machine types without a region", await machineTypes(request("GET", "/api/platform/v1/compute/cloud-accounts/acct-1/machine-types"), params({ cloudAccountId: "acct-1" }))],
      ["activity with a bad before", await hostActivity(request("GET", "/api/platform/v1/compute/hosts/h/activity?before=-3"), params({ hostId: "h" }))]
    ];
    for (const [label, response] of cases) expect([label, response.status]).toEqual([label, 400]);
    const notJson = await read(await drain(new Request(`${ORIGIN}/x`, { method: "POST", headers: { "idempotency-key": KEY }, body: "not json{" }), params({ hostId: "h" })));
    expect(notJson.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("hosts and activity", () => {
  it("drains and undrains", async () => {
    await drain(request("POST", "/api/platform/v1/compute/hosts/host-1/drain", { body: { draining: false } }), params({ hostId: "host-1" }));
    expect(fake.calls[0]).toEqual({ method: "drainHost", args: [{ kind: "install" }, "host-1", false, KEY] });
  });

  it("pages activity 50 at a time, newest first, and says whether older exists", async () => {
    const first = await read(await hostActivity(request("GET", "/api/platform/v1/compute/hosts/host-1/activity"), params({ hostId: "host-1" })));
    expect((first.body.activity as unknown[]).length).toBe(50);
    expect(first.body.more).toBe(true);
    expect(fake.calls[0]?.args[2]).toEqual({ limit: 51 });
    await hostActivity(request("GET", "/api/platform/v1/compute/hosts/host-1/activity?before=951"), params({ hostId: "host-1" }));
    expect(fake.calls[1]?.args[2]).toEqual({ beforeMs: 951, limit: 51 });
  });

  it("reads demand with its plain sentence", async () => {
    const answer = await read(await demand(request("GET", "/api/platform/v1/compute/demand")));
    expect((answer.body.demand as { pools: Array<{ message: string }> }).pools[0]?.message).toBe("Add 2 more compute hosts to run everything without waiting.");
  });
});

describe("pools", () => {
  it("lists pools including those from the file", async () => {
    const answer = await read(await listPools(request("GET", "/api/platform/v1/compute/pools")));
    expect((answer.body.pools as Array<{ source: string }>).map((pool) => pool.source)).toContain("file");
  });

  it("decides a pool as the kind it claims: enrolled by managing hosts, provisioned by managing cloud accounts", async () => {
    await savePool(request("PUT", "/api/platform/v1/compute/pools", { body: { ...POOL, kind: "enrolled", machines: null, poolId: "pool-a" } }));
    await savePool(request("PUT", "/api/platform/v1/compute/pools", { body: { ...POOL, poolId: "pool-cloud" } }));
    expect(decided.map((contract) => contract.action)).toEqual(["platform:SaveEnrolledComputePool", "platform:SaveProvisionedComputePool"]);
  });

  it("creates a pool under an id taken from its operation, so a retry is the same pool", async () => {
    await savePool(request("PUT", "/api/platform/v1/compute/pools", { body: POOL }));
    const sameOperation = `p-${createHash("sha256").update(KEY).digest("hex")}`;
    expect((fake.calls[1]?.args[1] as { poolId: string }).poolId).toBe(sameOperation);
  });

  it("will not change a pool from the server file, nor turn one kind into the other", async () => {
    const file = await read(await savePool(request("PUT", "/api/platform/v1/compute/pools", { body: { ...POOL, kind: "enrolled", machines: null, poolId: "pool-file" } })));
    expect([file.status, file.body.code]).toEqual([409, "compute.pool_from_file"]);
    const swap = await read(await savePool(request("PUT", "/api/platform/v1/compute/pools", { body: { ...POOL, kind: "enrolled", machines: null, poolId: "pool-cloud" } })));
    expect([swap.status, swap.body.code]).toEqual([409, "compute.pool_kind"]);
    expect(fake.calls.filter((call) => call.method === "savePool")).toHaveLength(0);
  });

  it("refuses a pool body that is not whole", async () => {
    for (const body of [{ ...POOL, machines: null }, { ...POOL, max: -1 }, { ...POOL, tenancy: "open" }, { ...POOL, allowPrivateRanges: ["not a range"] }, { ...POOL, hostReserve: { cpus: 1 } }]) {
      const answer = await read(await savePool(request("PUT", "/api/platform/v1/compute/pools", { body })));
      expect([JSON.stringify(body).slice(0, 60), answer.status]).toEqual([JSON.stringify(body).slice(0, 60), 400]);
    }
  });

  it("deletes a pool only as the right the pool needs, and never one from the file", async () => {
    const wrongKind = await read(await deletePool(request("DELETE", "/api/platform/v1/compute/pools/pool-cloud"), params({ poolId: "pool-cloud" })));
    expect([wrongKind.status, decided.at(-1)?.action]).toEqual([403, "platform:DeleteEnrolledComputePool"]);
    const right = await read(await deletePool(request("DELETE", "/api/platform/v1/compute/pools/pool-cloud?kind=provisioned"), params({ poolId: "pool-cloud" })));
    expect([right.status, decided.at(-1)?.action]).toEqual([200, "platform:DeleteProvisionedComputePool"]);
    const file = await read(await deletePool(request("DELETE", "/api/platform/v1/compute/pools/pool-file"), params({ poolId: "pool-file" })));
    expect(file.status).toBe(409);
    expect((await deletePool(request("DELETE", "/api/platform/v1/compute/pools/nope"), params({ poolId: "nope" }))).status).toBe(404);
    expect(fake.calls.filter((call) => call.method === "deletePool")).toHaveLength(1);
  });
});
