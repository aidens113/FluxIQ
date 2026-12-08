import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../middleware";
import { bindPanelSettings, unbindPanelSettings } from "../app/product/tests/bind-panel-settings";

/** A public deployment, as the self-hoster's settings file gives it. */
const PUBLIC = { "server.profile": "service", "server.publicOrigin": "https://app.getfluxiq.com" };

/**
 * One request through the middleware. `settings` given binds them as the server layer (`{}` forgets any bound layer,
 * leaving Core's defaults); left out, whatever a test bound stays. `env` is the process environment.
 */
function run(url: string, init: { method?: string; headers?: Record<string, string> } = {}, settings?: Record<string, unknown>, env: Record<string, string> = {}) {
  vi.unstubAllEnvs();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  if (settings !== undefined) {
    if (Object.keys(settings).length > 0) bindPanelSettings(settings);
    else unbindPanelSettings();
  }
  return middleware(new NextRequest(url, init));
}

afterEach(() => {
  vi.unstubAllEnvs();
  unbindPanelSettings();
});

describe("middleware", () => {
  it("rewrites /.well-known/fluxiq to /api/discovery", () => {
    const response = run("http://127.0.0.1:3000/.well-known/fluxiq");
    const target = new URL(response.headers.get("x-middleware-rewrite") ?? "");
    expect(target.pathname).toBe("/api/discovery");
    expect(target.port).toBe("3000");
  });
  it("refuses cross-site cookie writes on a public profile and passes same-origin", async () => {
    const cookie = "__Host-fluxiq_session=abc";
    const bad = run("https://app.getfluxiq.com/api/x", { method: "POST", headers: { cookie, origin: "https://getfluxiq.com", "sec-fetch-site": "same-site" } }, PUBLIC);
    expect(bad.status).toBe(403);
    expect(await bad.json()).toEqual({ ok: false, code: "cross_site_request" });
    const good = run("https://app.getfluxiq.com/api/x", { method: "POST", headers: { cookie, origin: "https://app.getfluxiq.com", "sec-fetch-site": "same-origin" } }, PUBLIC);
    expect(good.status).toBe(200);
    const bearer = run("https://app.getfluxiq.com/api/x", { method: "POST", headers: { cookie, authorization: "Bearer t", origin: "https://evil.example" } }, PUBLIC);
    expect(bearer.status).toBe(200);
    expect(run("https://app.getfluxiq.com/api/x", { method: "POST" }, PUBLIC).status).toBe(200);
  });
  it("keeps localhost and 127.0.0.1 working on a local install", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000"]) {
      const response = run(`http://${host}/api/x`, { method: "POST", headers: { cookie: "fluxiq_session=abc", origin: `http://${host}`, host } });
      expect(response.status).toBe(200);
    }
    const foreign = run("http://localhost:3000/api/x", { method: "POST", headers: { cookie: "fluxiq_session=abc", origin: "https://evil.example", host: "localhost:3000" } });
    expect(foreign.status).toBe(403);
  });
  it("refuses the operator-only endpoints on public profiles only", async () => {
    const path = "/api/programs/deployment-sync/sync";
    const refused = run(`https://app.getfluxiq.com${path}`, { method: "POST" }, PUBLIC);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ ok: false, code: "operator_only" });
    expect(run(`http://127.0.0.1:3000${path}`, { method: "POST" }, {}).status).toBe(200);
  });
  it("leaves the sign-in pages and health reachable with no session", () => {
    for (const path of ["/welcome", "/reset", "/setup", "/api/health"]) expect(run(`https://app.getfluxiq.com${path}`, {}, PUBLIC).status).toBe(200);
  });
  it("protects exact connection pages and API responses without relaxing cookie origin checks", () => {
    for (const route of ["/connect", "/connect/authorize", "/connect/done", "/api/connect/authorize", "/api/connect/token", "/api/connect/revoke"]) {
      const response = run(`https://app.getfluxiq.com${route}`, {}, PUBLIC);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    }
    const refused = run("https://app.getfluxiq.com/api/connect/authorize", { method: "POST", headers: { cookie: "__Host-fluxiq_session=synthetic", origin: "https://evil.example", "sec-fetch-site": "cross-site" } }, PUBLIC);
    expect(refused.status).toBe(403);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(run("https://app.getfluxiq.com/connectivity", {}, PUBLIC).headers.get("referrer-policy")).toBeNull();
  });
  it("rewrites a screen the panel preset hides to a path no route serves, so it answers 404", () => {
    bindPanelSettings({ "panel.preset": "task-automation" });
    const hidden = run("http://127.0.0.1:3000/data");
    expect(new URL(hidden.headers.get("x-middleware-rewrite") ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
    bindPanelSettings({ "panel.preset": "data-collection" });
    const tool = run("http://127.0.0.1:3000/settings/database-manager");
    expect(new URL(tool.headers.get("x-middleware-rewrite") ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
    const shown = run("http://127.0.0.1:3000/data");
    expect(shown.headers.get("x-middleware-rewrite")).toBeNull();
    expect(shown.status).toBe(200);
    // Branding and Compute are about the panel itself, so no preset hides them.
    for (const path of ["/settings/branding", "/settings/compute"]) expect(run(`http://127.0.0.1:3000${path}`).headers.get("x-middleware-rewrite")).toBeNull();
  });
  it("reads the preset from the self-hoster's settings file, with nothing bound in its own process", () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), "fluxiq-middleware-settings-"));
    try {
      const file = path.join(folder, "fluxiq.settings.json");
      writeFileSync(file, JSON.stringify({ version: 1, settings: { panel: { preset: "task-automation" } } }));
      const hidden = run("http://127.0.0.1:3000/data", {}, undefined, { FLUXIQ_SETTINGS_FILE: file });
      expect(new URL(hidden.headers.get("x-middleware-rewrite") ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
      expect(run("http://127.0.0.1:3000/data").headers.get("x-middleware-rewrite")).toBeNull();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  it("answers the sign-up page 404 before rendering unless server.signup is open on service", () => {
    const rewriteOf = (response: Response) => response.headers.get("x-middleware-rewrite");
    expect(new URL(rewriteOf(run("https://app.getfluxiq.com/signup", {}, PUBLIC)) ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
    expect(new URL(rewriteOf(run("http://127.0.0.1:3000/signup", {}, { "server.signup": "open" })) ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
    expect(rewriteOf(run("https://app.getfluxiq.com/signup", {}, { ...PUBLIC, "server.signup": "open" }))).toBeNull();
    expect(rewriteOf(run("https://app.getfluxiq.com/signup/submit", { method: "POST" }, PUBLIC))).toBeNull();
  });
  it("answers the plan page 404 before rendering while billing is off", () => {
    const rewriteOf = (response: Response) => response.headers.get("x-middleware-rewrite");
    expect(new URL(rewriteOf(run("https://app.getfluxiq.com/plans", {}, PUBLIC)) ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
    expect(new URL(rewriteOf(run("http://127.0.0.1:3000/plans", {}, {})) ?? "").pathname).toBe("/__fluxiq-hidden-by-panel-preset");
    expect(rewriteOf(run("https://app.getfluxiq.com/plans", {}, PUBLIC, { FLUXIQ_COMMERCE_CONFIG_FILE: "/run/secrets/commerce_config" }))).toBeNull();
    expect(rewriteOf(run("https://app.getfluxiq.com/api/platform/v1/commerce/checkout", {}, PUBLIC))).toBeNull();
  });
  it("refuses every request when the panel preset is unknown", async () => {
    bindPanelSettings({ "panel.preset": "no-such-preset" });
    const response = run("http://127.0.0.1:3000/");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, code: "deployment_misconfigured" });
  });
});
