// Settings > API keys: lists the person's keys without key material, makes one and shows its private half once
// (never again, and never in a log, storage or the address), adds a public key the person made, and revokes a
// key only after a confirmation. An IAM denial is said in words and offers no controls.

import React from "react";
import { readdirSync, readFileSync } from "node:fs";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiKeysSection } from "../ApiKeysSection";
import type { ApiKeyRow, ApiKeysApi } from "../api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SECRET = "fxkey1.MC4CAQAwBQYDK2VwBCIEIThisIsTheOnlyCopyOfThePrivateHalf";
const PUBLIC = "MCowBQYDK2VwAyEAthePublicHalfOfTheKeyInBase64urlFormAAAAAAA";
const settle = async () => { await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); }); };
const textOf = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map(textOf).join(""));
const all = (renderer: ReactTestRenderer) => textOf(renderer.root);
const button = (renderer: ReactTestRenderer, words: string) => {
  const found = renderer.root.findAll((node) => node.type === "button" && textOf(node) === words);
  if (found.length === 0) throw new Error(`no button "${words}" in: ${all(renderer)}`);
  return found[0] as ReactTestInstance;
};
const hasButton = (renderer: ReactTestRenderer, words: string) => renderer.root.findAll((node) => node.type === "button" && textOf(node) === words).length > 0;
const press = async (renderer: ReactTestRenderer, words: string) => {
  await act(async () => { button(renderer, words).props.onClick(); });
  await settle();
};

function fakeApi(start: ApiKeyRow[] = [], options: { forbidden?: boolean; refuseRegister?: boolean } = {}) {
  let keys = [...start];
  const calls: unknown[][] = [];
  const api: ApiKeysApi = {
    async list() {
      calls.push(["list"]);
      return options.forbidden ? { ok: false, forbidden: true, error: "Your role in this workspace does not let you manage API keys." } : { ok: true, keys: [...keys] };
    },
    async register(publicKey) {
      calls.push(["register", publicKey]);
      if (options.refuseRegister) return { ok: false, error: "FluxIQ could not add that key." };
      keys = [{ keyId: "fxk_new", createdAtMs: 3, lastUsedAtMs: null, revokedAtMs: null }, ...keys];
      return { ok: true, keyId: "fxk_new" };
    },
    async revoke(keyId) {
      calls.push(["revoke", keyId]);
      keys = keys.map((key) => (key.keyId === keyId ? { ...key, revokedAtMs: 9 } : key));
      return { ok: true };
    }
  };
  return { api, calls };
}

async function mount(api: ApiKeysApi, makePair: () => Promise<{ publicKey: string; secret: string } | null> = async () => ({ publicKey: PUBLIC, secret: SECRET })) {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => { renderer = create(<ApiKeysSection api={api} makePair={makePair} />); });
  await settle();
  return renderer as ReactTestRenderer;
}

const sinks = {
  setItem: vi.fn(), pushState: vi.fn(), replaceState: vi.fn(), writeText: vi.fn(async () => undefined),
  log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn()
};

beforeEach(() => {
  for (const sink of Object.values(sinks)) sink.mockClear();
  const storage = { setItem: sinks.setItem, getItem: () => null, removeItem: () => undefined, clear: () => undefined, key: () => null, length: 0 };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("window", { location: { origin: "https://panel.example.test" }, history: { pushState: sinks.pushState, replaceState: sinks.replaceState } });
  vi.stubGlobal("navigator", { clipboard: { writeText: sinks.writeText } });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(sinks[level]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectSecretNowhereButTheScreen() {
  for (const sink of [sinks.setItem, sinks.pushState, sinks.replaceState, sinks.log, sinks.info, sinks.warn, sinks.error, sinks.debug]) {
    expect(JSON.stringify(sink.mock.calls)).not.toContain(SECRET);
  }
}

describe("Settings > API keys", () => {
  it("lists each key by id with when it was added and used, and whether it works, with no key material", async () => {
    const { api } = fakeApi([
      { keyId: "fxk_live", createdAtMs: Date.UTC(2026, 10, 1), lastUsedAtMs: null, revokedAtMs: null },
      { keyId: "fxk_old", createdAtMs: Date.UTC(2026, 9, 1), lastUsedAtMs: Date.UTC(2026, 9, 2), revokedAtMs: Date.UTC(2026, 9, 3) }
    ]);
    const renderer = await mount(api);
    const text = all(renderer);
    expect(text).toContain("fxk_live");
    expect(text).toContain("not used yet");
    expect(text).toContain("Working");
    expect(text).toContain("fxk_old");
    expect(text).toContain("Revoked");
    expect(text).toContain("acts as you, with what your role allows");
    expect(hasButton(renderer, "Revoke")).toBe(true);
    expect(renderer.root.findAll((node) => node.type === "button" && textOf(node) === "Revoke")).toHaveLength(1);
  });

  it("makes a key by sending only its public half, shows the private half once with Copy and a warning, then forgets it", async () => {
    const { api, calls } = fakeApi();
    const renderer = await mount(api);
    expect(all(renderer)).toContain("You have no API keys here yet.");
    await press(renderer, "Make a key");
    expect(calls).toContainEqual(["register", PUBLIC]);
    expect(JSON.stringify(calls)).not.toContain(SECRET);
    const shown = all(renderer);
    expect(shown).toContain(SECRET);
    expect(shown).toContain("This is the only time FluxIQ shows it");
    expect(shown).toContain('FluxIQ.connect({ url: "https://panel.example.test" })');
    // The secret is text on the screen only: never in an attribute such as a label or a title.
    for (const node of renderer.root.findAll(() => true)) {
      for (const [name, value] of Object.entries(node.props)) if (name !== "children" && name !== "secret" && typeof value === "string") expect(value).not.toContain(SECRET);
    }
    await act(async () => { await renderer.root.findByProps({ "aria-label": "Copy the new key" }).props.onClick(); });
    expect(sinks.writeText).toHaveBeenCalledWith(SECRET);
    expect(all(renderer)).toContain("Copied.");

    await press(renderer, "I have saved it");
    expect(all(renderer)).not.toContain(SECRET);
    expect(all(renderer)).toContain("fxk_new");
    // A later render, after the list reloads, does not bring it back.
    await act(async () => { renderer.update(<ApiKeysSection api={api} makePair={async () => null} />); });
    await settle();
    expect(all(renderer)).not.toContain(SECRET);
    expectSecretNowhereButTheScreen();
  });

  it("never shows the private half of a key the server did not register", async () => {
    const { api } = fakeApi([], { refuseRegister: true });
    const renderer = await mount(api);
    await press(renderer, "Make a key");
    expect(all(renderer)).not.toContain(SECRET);
    expect(all(renderer)).toContain("FluxIQ could not add that key.");
    expectSecretNowhereButTheScreen();
  });

  it("offers the paste box when this browser cannot make a key", async () => {
    const { api, calls } = fakeApi();
    const renderer = await mount(api, async () => null);
    await press(renderer, "Make a key");
    expect(all(renderer)).toContain("This browser cannot make a key");
    expect(renderer.root.findAllByType("textarea")).toHaveLength(1);
    expect(calls.some((call) => call[0] === "register")).toBe(false);
  });

  it("says so when the browser fails to make a key, and sends nothing", async () => {
    const { api, calls } = fakeApi();
    const renderer = await mount(api, async () => { throw new Error("operation failed"); });
    await press(renderer, "Make a key");
    expect(all(renderer)).toContain("could not make a key just now");
    expect(calls.some((call) => call[0] === "register")).toBe(false);
    expect(hasButton(renderer, "Make a key")).toBe(true);
  });

  it("adds a public key the person made, and refuses a pasted private key without sending it", async () => {
    const { api, calls } = fakeApi();
    const renderer = await mount(api);
    await press(renderer, "Add a key you made");
    const typeAndSubmit = async (text: string) => {
      await act(async () => { renderer.root.findByType("textarea").props.onChange({ target: { value: text } }); });
      await act(async () => { renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
      await settle();
    };
    await typeAndSubmit("-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA\n-----END PRIVATE KEY-----");
    expect(all(renderer)).toContain("That is a private key.");
    expect(calls.some((call) => call[0] === "register")).toBe(false);
    const spki = "MCowBQYDK2VwAyEA" + "A".repeat(43);
    await typeAndSubmit(spki);
    expect(calls).toContainEqual(["register", spki]);
    expect(all(renderer)).toContain("Added fxk_new.");
  });

  it("revokes a key only after the person confirms, and Keep it sends nothing", async () => {
    const { api, calls } = fakeApi([{ keyId: "fxk_live", createdAtMs: 1, lastUsedAtMs: 2, revokedAtMs: null }]);
    const renderer = await mount(api);
    await press(renderer, "Revoke");
    expect(all(renderer)).toContain("Programs using it stop connecting at once");
    await press(renderer, "Keep it");
    expect(calls.some((call) => call[0] === "revoke")).toBe(false);
    expect(all(renderer)).not.toContain("stop connecting at once");
    await press(renderer, "Revoke");
    await press(renderer, "Revoke key");
    expect(calls).toContainEqual(["revoke", "fxk_live"]);
    expect(all(renderer)).toContain("Revoked fxk_live.");
    expect(hasButton(renderer, "Revoke")).toBe(false);
  });

  it("says when IAM does not let the person manage keys, and offers no way to make or revoke one", async () => {
    const { api } = fakeApi([], { forbidden: true });
    const renderer = await mount(api);
    expect(all(renderer)).toContain("does not let you manage API keys");
    expect(hasButton(renderer, "Make a key")).toBe(false);
    expect(hasButton(renderer, "Add a key you made")).toBe(false);
    expect(hasButton(renderer, "Try again")).toBe(false);
  });

  it("has no code that could put a key into storage, the address, a log or a beacon", () => {
    const sources = ["../", "../api/"].flatMap((relative) => {
      const folder = new URL(relative, import.meta.url);
      return readdirSync(folder).filter((name) => /\.tsx?$/u.test(name)).map((name) => readFileSync(new URL(name, folder), "utf8"));
    });
    expect(sources.length).toBeGreaterThan(8);
    for (const source of sources) expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|console\.|history\.|pushState|replaceState|location\.(href|hash|search|assign|replace)|sendBeacon|telemetry|PublishPanelPage/u);
  });
});
