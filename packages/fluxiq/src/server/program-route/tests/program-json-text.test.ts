import { describe, expect, it, vi } from "vitest";
import { programJsonText } from "../program-json-text.ts";

describe("programJsonText", () => {
  it("writes an answer as JSON with its status", () => {
    expect(programJsonText("automation-studio", "list-conversations", { ok: true, payload: { items: [] } }, 200)).toEqual({ status: 200, text: "{\"ok\":true,\"payload\":{\"items\":[]}}" });
  });

  it.each([1_000, 10_000])("writes an answer nested %i deep whole", (levels) => {
    let payload: unknown = "inner";
    for (let level = 0; level < levels; level += 1) payload = [payload];
    expect(programJsonText("automation-studio", "get-state", { ok: true, payload }, 200)).toEqual({ status: 200, text: `{"ok":true,"payload":${"[".repeat(levels)}"inner"${"]".repeat(levels)}}` });
  });

  it("answers 500 with a reason when the body cannot be written as JSON", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const written = programJsonText("automation-studio", "list-runtime-sessions", cyclic, 200);
    expect(written.status).toBe(500);
    expect(JSON.parse(written.text)).toMatchObject({ ok: false, errorCode: "response.unserializable" });
    error.mockRestore();
  });
});
