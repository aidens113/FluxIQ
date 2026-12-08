import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const discovery = vi.hoisted(() => ({ built: { ok: true, document: {} } as { ok: boolean; document?: unknown } }));
vi.mock("../../../api/discovery", () => ({ buildDiscoveryDocument: () => discovery.built }));
import { hostedPagesOn, visiblePanelPages } from "..";
import { bindPanelSettings, unbindPanelSettings } from "../../tests/bind-panel-settings";

const env = {};
/** The service profile, as the self-hoster's settings file gives it. */
const bindService = () => bindPanelSettings({ "server.profile": "service", "server.publicOrigin": "https://app.example.com" });
const everyPage = ["home", "cloud", "data", "billing", "settings"] as const;

beforeEach(() => { discovery.built = { ok: true, document: {} }; });
afterEach(unbindPanelSettings);

describe("hostedPagesOn", () => {
  it("has nothing on for a local profile with cloudEnvironments absent", () => {
    expect(hostedPagesOn(env)).toEqual([]);
  });
  it("turns Cloud on only when the discovery document says cloudEnvironments is true", () => {
    discovery.built = { ok: true, document: { cloudEnvironments: true } };
    expect(hostedPagesOn(env)).toEqual(["cloud"]);
    discovery.built = { ok: true, document: { cloudEnvironments: "yes" } };
    expect(hostedPagesOn(env)).toEqual([]);
    discovery.built = { ok: false };
    expect(hostedPagesOn(env)).toEqual([]);
  });
  it("turns Usage and billing on for the service profile", () => {
    bindService();
    expect(hostedPagesOn(env)).toEqual(["billing"]);
    discovery.built = { ok: true, document: { cloudEnvironments: true } };
    expect(hostedPagesOn(env)).toEqual(["cloud", "billing"]);
  });
  it("says so when the deployment settings cannot be read, rather than quietly hiding pages", () => {
    bindPanelSettings({ "server.profile": "nonsense" });
    expect(() => hostedPagesOn(env)).toThrow();
  });
});

describe("visiblePanelPages", () => {
  it("hides the hosted pages while they are off and keeps the rest in order", () => {
    expect(visiblePanelPages(everyPage, env)).toEqual(["home", "data", "settings"]);
  });
  it("shows them when on", () => {
    discovery.built = { ok: true, document: { cloudEnvironments: true } };
    bindService();
    expect(visiblePanelPages(everyPage, env)).toEqual([...everyPage]);
  });
});
