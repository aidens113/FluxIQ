// Settings, Compute in a real browser: the hosts table with search and a status filter, a host's detail and its
// activity (newest 50, then Show older), Drain and Remove, "Add a compute host" with the token shown apart and
// once, the pools table (a file pool is read-only), the demand notice and cloud accounts (an access key pasted
// once and never shown again).
//
// The fixture host runs no compute (the engine's compute driver needs Docker hosts), so its management routes
// answer 404 `compute.disabled`: the first test checks that real answer. The rest give the browser a scripted
// compute server for /api/platform/v1/compute/** (`page.route`), so what is tested is the page in a real
// browser against the routes' documented answers; the routes themselves are tested beside their code.
// Runs against the fixture host (see e2e/README.md). No model call, no real cloud account.
import { expect, test, type Page, type Route } from "@playwright/test";
import { readUiFixtureManifest, type UiFixtureManifest } from "./support/app-fixture";
import { signInToPanel } from "./support/panel-fixture";

let manifest: UiFixtureManifest;

test.setTimeout(120_000);

test.beforeAll(async () => {
  manifest = await readUiFixtureManifest();
});

test.beforeEach(async ({ page }) => {
  await signInToPanel(page, manifest);
});

const GB = 1e9;
const NOW = Date.now();
const host = (hostId: string, name: string, extra: Record<string, unknown> = {}) => ({
  hostId, poolId: "pool-office", poolName: "Office machines", origin: "https://panel.example.test", joinedFrom: "203.0.113.7",
  facts: { name, os: "linux", arch: "x64", dockerVersion: "27.1.0", agentVersion: "1.0.0", reported: { memoryBytes: 16 * GB, cpus: 8, diskBytes: 200 * GB } },
  confirmed: { memoryBytes: 16 * GB, cpus: 8, diskBytes: 200 * GB }, inUse: { memoryBytes: 2 * GB, cpus: 1, diskBytes: 4 * GB },
  connection: "online", draining: false, suspectReason: null, needsUpdate: false, environmentIds: ["env-1", "env-2"], joinedAtMs: NOW - 86_400_000, lastSeenAtMs: NOW - 5_000, ...extra
});
const pool = (poolId: string, name: string, extra: Record<string, unknown> = {}) => ({
  poolId, name, kind: "enrolled", source: "panel", machines: null, min: 0, max: 4, headroom: 1, quietPeriodMinutes: 10, tenancy: "shared",
  hostReserve: { memoryBytes: GB, cpus: 1, diskBytes: 5 * GB }, allowPrivateRanges: [], ...extra
});

type Seen = { method: string; path: string; key: string | null; body: unknown };

/** A scripted compute server: state the page reads and changes, and every request it saw. */
async function scriptComputeServer(page: Page) {
  const state = {
    hosts: [host("host-a", "build-box-1"), host("host-b", "build-box-2", { connection: "offline", lastSeenAtMs: NOW - 3_600_000, environmentIds: [] }), host("host-c", "old-agent", { needsUpdate: true })],
    pools: [pool("pool-office", "Office machines"), pool("pool-file", "From the server file", { source: "file" })],
    accounts: [{ cloudAccountId: "acct-1", provider: "aws", name: "Production AWS", method: "role", externalId: "ext-1", status: "verified", lastError: null, hasAccessKey: false }] as Array<Record<string, unknown>>
  };
  const seen: Seen[] = [];
  const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/platform/v1/compute/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/platform/v1/compute", "");
    const method = request.method();
    const body = request.postData() === null ? undefined : JSON.parse(request.postData() as string);
    seen.push({ method, path: path + url.search, key: request.headers()["idempotency-key"] ?? null, body });
    if (method === "GET" && path === "/hosts") return answer(route, { ok: true, hosts: state.hosts });
    if (method === "GET" && path === "/pools") return answer(route, { ok: true, pools: state.pools });
    if (method === "GET" && path === "/cloud-accounts") return answer(route, { ok: true, accounts: state.accounts });
    if (method === "GET" && path === "/demand") return answer(route, { ok: true, demand: { pools: [{ poolId: "pool-office", running: 3, starting: 0, waiting: 2, hosts: 3, hostsOnline: 2, hostsWanted: 2, message: "Add 2 more compute hosts to run everything without waiting." }] } });
    const activity = /^\/hosts\/([^/]+)\/activity$/u.exec(path);
    if (method === "GET" && activity) {
      const before = Number(url.searchParams.get("before") ?? "1000000");
      const start = before >= 1_000_000 ? 0 : 50;
      const rows = Array.from({ length: before >= 1_000_000 ? 50 : 20 }, (_, index) => ({ hostId: activity[1], atMs: NOW - (start + index) * 1000, kind: "operation", detail: `Operation number ${start + index + 1}`, ok: true }));
      return answer(route, { ok: true, activity: rows, more: before >= 1_000_000 });
    }
    const drain = /^\/hosts\/([^/]+)\/drain$/u.exec(path);
    if (method === "POST" && drain) {
      state.hosts = state.hosts.map((item) => (item.hostId === drain[1] ? { ...item, draining: (body as { draining: boolean }).draining } : item));
      return answer(route, { ok: true, host: state.hosts.find((item) => item.hostId === drain[1]) });
    }
    const removal = /^\/hosts\/([^/]+)$/u.exec(path);
    if (method === "DELETE" && removal) {
      state.hosts = state.hosts.filter((item) => item.hostId !== removal[1]);
      return answer(route, { ok: true });
    }
    if (method === "POST" && path === "/enrolment-tokens") {
      return answer(route, { ok: true, tokenId: "tok-1", token: "fx_enrol_ONE_TIME_VALUE", expiresAtMs: NOW + 3_600_000, usesLeft: (body as { uses: number }).uses, command: "fluxiq compute join https://panel.example.test", dockerCommand: "docker run --rm fluxiq/compute-host join https://panel.example.test" });
    }
    if (method === "PUT" && path === "/pools") {
      const input = body as Record<string, unknown>;
      const saved = { ...pool(String(input.poolId ?? "pool-new"), String(input.name)), ...input, source: "panel" };
      state.pools = [...state.pools.filter((item) => item.poolId !== saved.poolId), saved];
      return answer(route, { ok: true, pool: saved });
    }
    if (method === "POST" && path === "/cloud-accounts") {
      const input = body as { name: string; method: "role" | "access-key" };
      state.accounts = [...state.accounts, { cloudAccountId: "acct-2", provider: "aws", name: input.name, method: input.method, externalId: "ext-2", status: "pending", lastError: null, hasAccessKey: input.method === "access-key" }];
      return answer(route, { ok: true, cloudAccountId: "acct-2", externalId: "ext-2", templateUrl: "https://console.aws.example.test/template?externalId=ext-2" }, 201);
    }
    if (method === "POST" && /^\/cloud-accounts\/[^/]+\/verify$/u.test(path)) {
      state.accounts = state.accounts.map((item) => (item.cloudAccountId === "acct-2" ? { ...item, status: "verified" } : item));
      return answer(route, { ok: true, account: state.accounts.find((item) => item.cloudAccountId === "acct-2") ?? state.accounts[0] });
    }
    if (method === "GET" && /\/machine-types$/u.test(path)) return answer(route, { ok: true, machineTypes: [{ id: "m5.large", cpus: 2, memoryBytes: 8 * GB }] });
    return answer(route, { ok: false, code: "compute.not_found", error: "Not scripted." }, 404);
  });
  return { state, seen };
}

async function openPage(page: Page) {
  await page.goto("/settings/compute", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Compute", exact: true })).toBeVisible();
}

test("a server that runs no compute says so plainly, with no tables", async ({ page }) => {
  await openPage(page);
  await expect(page.getByText("This server runs cloud browsers on its own machine")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("lists hosts with a status each, and the demand notice says how many to add", async ({ page }) => {
  await scriptComputeServer(page);
  await openPage(page);
  const table = page.getByRole("table", { name: "Compute hosts" });
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("row", { name: /build-box-1/ })).toContainText("online");
  await expect(table.getByRole("row", { name: /build-box-2/ })).toContainText("offline");
  await expect(table.getByRole("row", { name: /old-agent/ })).toContainText("needs update");
  await expect(page.getByText("Add 2 more compute hosts to run everything without waiting.")).toBeVisible();
});

test("search and the status filter narrow the hosts, and say when none match", async ({ page }) => {
  await scriptComputeServer(page);
  await openPage(page);
  const table = page.getByRole("table", { name: "Compute hosts" });
  await page.getByLabel("Search hosts").fill("box-2");
  await expect(table.getByRole("row")).toHaveCount(2);
  await page.getByLabel("Search hosts").fill("");
  await page.getByLabel("Status").selectOption("needs update");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("old-agent");
  await page.getByLabel("Status").selectOption("draining");
  await expect(table).toContainText("No host matches.");
});

test("a host's detail shows where it joined from and its machine, and its activity pages in 50s", async ({ page }) => {
  await scriptComputeServer(page);
  await openPage(page);
  await page.getByRole("button", { name: "build-box-1" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("203.0.113.7");
  await expect(dialog).toContainText("Docker");
  await expect(dialog).toContainText("27.1.0");
  await expect(dialog).toContainText("8 CPUs, 16 GB memory");
  await expect(dialog).toContainText("env-1, env-2");
  const activity = dialog.getByRole("list", { name: "Recent activity" });
  await expect(activity.getByRole("listitem")).toHaveCount(50);
  await dialog.getByRole("button", { name: "Show older" }).click();
  await expect(activity.getByRole("listitem")).toHaveCount(70);
  await expect(dialog.getByRole("button", { name: "Show older" })).toHaveCount(0);
});

test("Drain sends one idempotent change and shows Resume; Remove asks first", async ({ page }) => {
  const server = await scriptComputeServer(page);
  await openPage(page);
  const row = page.getByRole("row", { name: /build-box-1/ });
  await row.getByRole("button", { name: "Drain" }).click();
  await expect(page.getByRole("row", { name: /build-box-1/ })).toContainText("draining");
  const drained = server.seen.find((entry) => entry.method === "POST" && entry.path === "/hosts/host-a/drain");
  expect(drained?.body).toEqual({ draining: true });
  expect(drained?.key).toMatch(/^panel-/u);
  await page.getByRole("row", { name: /build-box-1/ }).getByRole("button", { name: "Resume" }).click();
  await expect(page.getByRole("row", { name: /build-box-1/ })).toContainText("online");

  await page.getByRole("row", { name: /build-box-2/ }).getByRole("button", { name: "Remove" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Remove this compute host?");
  expect(server.seen.some((entry) => entry.method === "DELETE")).toBe(false);
  await confirm.getByRole("button", { name: "Remove host" }).click();
  await expect(page.getByRole("row", { name: /build-box-2/ })).toHaveCount(0);
  expect(server.seen.find((entry) => entry.method === "DELETE")?.key).toMatch(/^panel-/u);
});

test("Add a compute host shows the command and the token apart, once", async ({ page }) => {
  const server = await scriptComputeServer(page);
  await openPage(page);
  await page.getByRole("button", { name: "Add a compute host" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Make a token" }).click();
  await expect(dialog.getByLabel("Join command")).toHaveText("fluxiq compute join https://panel.example.test");
  await expect(dialog.getByLabel("Docker join command")).toContainText("docker run");
  await expect(dialog.getByLabel("Enrolment token")).toHaveText("fx_enrol_ONE_TIME_VALUE");
  // The token is in no command.
  expect(await dialog.getByLabel("Join command").textContent()).not.toContain("fx_enrol");
  expect(await dialog.getByLabel("Docker join command").textContent()).not.toContain("fx_enrol");
  expect(server.seen.find((entry) => entry.path === "/enrolment-tokens" && entry.method === "POST")?.body).toEqual({ poolId: "pool-office", uses: 1, expiresInMinutes: 60 });
  await dialog.getByRole("button", { name: "Done" }).click();
  // Opened again, it asks for a new token and holds the old one nowhere on the page.
  await page.getByRole("button", { name: "Add a compute host" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Make a token" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("fx_enrol_ONE_TIME_VALUE");
});

test("a pool from the server file is read-only; another can be edited and saved", async ({ page }) => {
  const server = await scriptComputeServer(page);
  await openPage(page);
  const table = page.getByRole("table", { name: "Pools" });
  const fileRow = table.getByRole("row", { name: /From the server file/ });
  await expect(fileRow).toContainText("Read-only");
  await expect(fileRow.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await table.getByRole("row", { name: /Office machines/ }).getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Most hosts").fill("6");
  await dialog.getByRole("button", { name: "Save pool" }).click();
  await expect(table.getByRole("row", { name: /Office machines/ })).toContainText("0 to 6");
  const saved = server.seen.find((entry) => entry.method === "PUT");
  expect(saved?.key).toMatch(/^panel-/u);
  expect(saved?.body).toMatchObject({ poolId: "pool-office", kind: "enrolled", max: 6 });
});

test("a pasted access key goes to the server once, is never shown again, and the account then offers 'Use this account for compute'", async ({ page }) => {
  const server = await scriptComputeServer(page);
  await openPage(page);
  await page.getByRole("button", { name: "Connect a cloud account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Own datacentre");
  await dialog.getByLabel("How to connect").selectOption("access-key");
  await expect(dialog.getByLabel("Secret access key")).toHaveAttribute("type", "password");
  await dialog.getByLabel("Access key id").fill("AKIATESTID");
  await dialog.getByLabel("Secret access key").fill("pasted-secret-value");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await expect(dialog.getByText("Connected")).toBeVisible();
  const sent = server.seen.find((entry) => entry.method === "POST" && entry.path === "/cloud-accounts");
  expect(sent?.body).toMatchObject({ method: "access-key", accessKey: { id: "AKIATESTID", secret: "pasted-secret-value" } });
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("body")).not.toContainText("pasted-secret-value");
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  const row = page.getByRole("table", { name: "Cloud accounts" }).getByRole("row", { name: /Own datacentre/ });
  await expect(row).toContainText("An access key (sealed)");
  await row.getByRole("button", { name: "Use this account for compute" }).click();
  await expect(page.getByRole("dialog").getByLabel("Cloud account")).toHaveValue("acct-2");
});

test("on a phone the page has no sideways scroll", async ({ page }) => {
  await scriptComputeServer(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await openPage(page);
  await expect(page.getByRole("table", { name: "Compute hosts" })).toBeVisible();
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(fits).toBe(true);
});
