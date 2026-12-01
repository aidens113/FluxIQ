import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import { defaultEnvironment } from "../index.ts";

const environment = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: "kiosk",
  attributes: { role: { weight: 10, showToModel: true }, text: { weight: 20, showToModel: true } },
  identity: { idFrom: ["role", "text"] },
  actions: { tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) } },
  recording: {},
  guidance: { instructions: "Tap a control by its id." }
});

describe("defaultEnvironment", () => {
  it("finds an environment a module default-exports", () => {
    expect(defaultEnvironment({ default: environment })).toBe(environment);
  });

  it("finds one a CommonJS module exports as `default` of its `module.exports`", () => {
    expect(defaultEnvironment({ default: { default: environment } })).toBe(environment);
  });

  it("leaves a host function, a plain object and a missing default alone", () => {
    expect(defaultEnvironment({ default: () => undefined })).toBeNull();
    expect(defaultEnvironment({ default: { registerFluxIQHost: () => undefined } })).toBeNull();
    expect(defaultEnvironment({ default: { id: "kiosk" } })).toBeNull();
    expect(defaultEnvironment({})).toBeNull();
  });
});
