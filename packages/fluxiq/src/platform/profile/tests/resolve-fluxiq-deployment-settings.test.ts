import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bindServerSettings, parseServerSettingsFile } from "../../server-settings/index.ts";
import { resolveFluxIQDeploymentSettings } from "../index.ts";

const HOSTED = { publicOrigin: "https://app.example.com" };
const fileLayer = (server: Record<string, unknown>) =>
  parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server } }), "fluxiq.settings.json").layer;

const roots: string[] = [];
afterEach(() => {
  bindServerSettings({});
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("resolveFluxIQDeploymentSettings defaults", () => {
  it("local equals today's behaviour and ignores legacy FLUXIQ_* env vars", () => {
    const legacyIgnored = resolveFluxIQDeploymentSettings({
      FLUXIQ_PROFILE: "service",
      FLUXIQ_PUBLIC_ORIGIN: "https://ignored.example.com",
      FLUXIQ_TRUST_PROXY: "true",
      FLUXIQ_CLIENT_GATEWAY_PORT: "9999"
    });
    const expected = {
      profile: "local",
      public: false,
      publicOrigin: "http://127.0.0.1:3000",
      gateway: {
        enabled: true,
        host: "127.0.0.1",
        port: 4777,
        path: "/client",
        loopbackBind: true,
        publicUrl: "ws://127.0.0.1:4777/client",
        allowedOrigins: undefined,
        limits: { maxFrameBytes: 268435456, helloDeadlineMs: null, messagesPerSecond: null, messageBurst: null, pendingPairingsPerAddress: null, pendingPairingsTotal: 1000 }
      },
      trustProxy: false,
      drainSeconds: 0,
      session: { name: "fluxiq_session", secure: false },
      setupCodeFile: null,
      signup: "off",
      logFormat: "text"
    };
    expect(resolveFluxIQDeploymentSettings({})).toEqual(expected);
    expect(legacyIgnored).toEqual(expected);
  });

  it.each(["self-hosted", "service"] as const)("%s uses the hosted defaults from the settings file layer", (profile) => {
    const settings = resolveFluxIQDeploymentSettings(fileLayer({ profile, ...HOSTED }));
    expect(settings.gateway.limits).toEqual({ maxFrameBytes: 16777216, helloDeadlineMs: 10000, messagesPerSecond: 50, messageBurst: 200, pendingPairingsPerAddress: 5, pendingPairingsTotal: 1000 });
    expect(settings.drainSeconds).toBe(30);
    expect(settings.logFormat).toBe("json");
    expect(settings.gateway.publicUrl).toBe("wss://app.example.com/client");
    expect(settings.session).toEqual({ name: "__Host-fluxiq_session", secure: true });
  });

  it("local PORT feeds the default origin", () => {
    expect(resolveFluxIQDeploymentSettings({ PORT: "4000" }).publicOrigin).toBe("http://127.0.0.1:4000");
  });

  it("loads overrides from FLUXIQ_SETTINGS_FILE over defaults", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "fluxiq-profile-settings-"));
    roots.push(dir);
    const settingsPath = path.join(dir, "fluxiq.settings.json");
    writeFileSync(settingsPath, JSON.stringify({ version: 1, settings: { server: { profile: "service", publicOrigin: "https://file.example.org", trustProxy: true, drainSeconds: 15, gateway: { port: 5111 } } } }));
    const settings = resolveFluxIQDeploymentSettings({ FLUXIQ_SETTINGS_FILE: settingsPath });
    expect(settings).toMatchObject({ profile: "service", publicOrigin: "https://file.example.org", trustProxy: true, drainSeconds: 15 });
    expect(settings.gateway.port).toBe(5111);
  });

  it("service is public even on loopback; self-hosted only beyond it", () => {
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "service", ...HOSTED })).public).toBe(true);
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "self-hosted", ...HOSTED })).public).toBe(false);
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "self-hosted", ...HOSTED, gateway: { host: "0.0.0.0" } })).public).toBe(true);
  });
});

describe("resolveFluxIQDeploymentSettings overrides", () => {
  it("reads gateway host, port, path, origins and the public URL from the settings file layer", () => {
    const settings = resolveFluxIQDeploymentSettings(fileLayer({
      gateway: {
        host: "0.0.0.0",
        port: 5000,
        path: "gw",
        allowedOrigins: [" https://a.example ", "https://b.example"],
        enabled: false
      }
    }));
    expect(settings.gateway).toMatchObject({ enabled: false, host: "0.0.0.0", port: 5000, path: "/gw", loopbackBind: false, publicUrl: "ws://127.0.0.1:5000/gw", allowedOrigins: ["https://a.example", "https://b.example"] });
    expect(settings.public).toBe(true);
    expect(resolveFluxIQDeploymentSettings(fileLayer({ gateway: { publicUrl: "wss://x.example/c" } })).gateway.publicUrl).toBe("wss://x.example/c");
    expect(resolveFluxIQDeploymentSettings(fileLayer({ gateway: { host: "::1" } })).gateway.publicUrl).toBe("ws://[::1]:4777/client");
  });

  it("empty allowed origins list is undefined", () => {
    expect(resolveFluxIQDeploymentSettings(fileLayer({ gateway: { allowedOrigins: [] } })).gateway.allowedOrigins).toBeUndefined();
  });

  it("uses ws only for a self-hosted http loopback origin, keeping the port", () => {
    const settings = resolveFluxIQDeploymentSettings(fileLayer({ profile: "self-hosted", publicOrigin: "http://localhost:8080" }));
    expect(settings.gateway.publicUrl).toBe("ws://localhost:8080/client");
    expect(settings.session).toEqual({ name: "fluxiq_session", secure: false });
    expect(resolveFluxIQDeploymentSettings({ NODE_ENV: "production" }, fileLayer({ profile: "self-hosted", publicOrigin: "http://example.com" })).gateway.publicUrl).toBe("wss://example.com/client");
  });

  it("limits accept 0 for nullable ones and positive numbers", () => {
    const settings = resolveFluxIQDeploymentSettings(fileLayer({
      profile: "self-hosted",
      ...HOSTED,
      drainSeconds: 5,
      gateway: {
        limits: {
          helloDeadlineMs: 0,
          messagesPerSecond: 0,
          messageBurst: 7,
          maxFrameBytes: 1024,
          pendingPairingsTotal: 9,
          pendingPairingsPerAddress: 2
        }
      }
    }));
    expect(settings.gateway.limits).toEqual({ maxFrameBytes: 1024, helloDeadlineMs: null, messagesPerSecond: null, messageBurst: 7, pendingPairingsPerAddress: 2, pendingPairingsTotal: 9 });
    expect(settings.drainSeconds).toBe(5);
  });

  it("reads proxy trust, setup code file and log format", () => {
    const settings = resolveFluxIQDeploymentSettings(fileLayer({ trustProxy: true, setupCodeFile: "/run/code", logFormat: "json" }));
    expect(settings).toMatchObject({ trustProxy: true, setupCodeFile: "/run/code", logFormat: "json" });
    expect(resolveFluxIQDeploymentSettings(fileLayer({ trustProxy: false })).trustProxy).toBe(false);
  });

  it("session: http origin is secure only in production", () => {
    expect(resolveFluxIQDeploymentSettings({ NODE_ENV: "production" }).session).toEqual({ name: "fluxiq_session", secure: true });
    expect(resolveFluxIQDeploymentSettings(fileLayer({ publicOrigin: "https://x.example" })).session).toEqual({ name: "__Host-fluxiq_session", secure: true });
  });

  it("canonicalises the public origin", () => {
    expect(resolveFluxIQDeploymentSettings(fileLayer({ profile: "service", publicOrigin: "https://App.Example.com:443/path" })).publicOrigin).toBe("https://app.example.com");
  });
});

describe("resolveFluxIQDeploymentSettings refusals", () => {
  it("throws on an invalid profile", () => {
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.profile": "prod" } })).toThrow(/server\.profile/u);
  });
  it.each(["self-hosted", "service"] as const)("throws without a public origin on %s", (profile) => {
    expect(() => resolveFluxIQDeploymentSettings(fileLayer({ profile }))).toThrow(/server\.publicOrigin is required/u);
  });
  it("throws on an http service origin and on a malformed or non-http origin", () => {
    expect(() => resolveFluxIQDeploymentSettings(fileLayer({ profile: "service", publicOrigin: "http://app.example.com" }))).toThrow(/https/u);
    expect(() => resolveFluxIQDeploymentSettings(fileLayer({ publicOrigin: "not a url" }))).toThrow(/server\.publicOrigin/u);
    expect(() => resolveFluxIQDeploymentSettings(fileLayer({ publicOrigin: "ftp://x.example" }))).toThrow(/http/u);
  });
  it("throws on invalid limits, ports and drain in a raw server layer, naming the setting only", () => {
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.gateway.limits.messageBurst": "lots" } })).toThrow(/messageBurst/u);
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.gateway.limits.maxFrameBytes": 0 } })).toThrow(/maxFrameBytes/u);
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.gateway.port": 99999 } })).toThrow(/server\.gateway\.port/u);
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.drainSeconds": -1 } })).toThrow(/drainSeconds/u);
    expect(() => resolveFluxIQDeploymentSettings({ values: { "server.gateway.limits.pendingPairingsTotal": "secret-x" } })).not.toThrow(/secret-x/u);
  });
});

describe("resolveFluxIQDeploymentSettings drain", () => {
  it("reads 0 as no drain on any profile", () => {
    const hosted = { profile: "service", publicOrigin: "https://app.example.org" };
    expect(resolveFluxIQDeploymentSettings(fileLayer({ ...hosted, drainSeconds: 0 })).drainSeconds).toBe(0);
    expect(resolveFluxIQDeploymentSettings(fileLayer({ ...hosted, drainSeconds: 12 })).drainSeconds).toBe(12);
    expect(resolveFluxIQDeploymentSettings(fileLayer({ drainSeconds: 0 })).drainSeconds).toBe(0);
  });
});
