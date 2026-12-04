import { describe, expect, it, vi } from "vitest";
import { readEveryPage } from "../read-every-page";
import type { ProgramCommandTransport } from "../program-transport";

const transport = (post: unknown) => ({ post, get: vi.fn() }) as unknown as ProgramCommandTransport;

function listing(total: number) {
  return vi.fn(async (_command: string, payload: Record<string, unknown>) => {
    const offset = Number(payload.offset);
    const limit = Number(payload.limit);
    const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, index) => ({ id: offset + index }));
    return { ok: true, payload: { items, page: { total, limit, offset } } };
  });
}

describe("readEveryPage", () => {
  it("t1131 finding 16: reads every page of a list longer than one page", async () => {
    const post = listing(250);
    const result = await readEveryPage(transport(post), "list-things", { projectId: "p" }, "items", 100);
    expect(result.ok).toBe(true);
    expect(result.payload?.items).toHaveLength(250);
    expect(result.payload?.items?.at(-1)).toEqual({ id: 249 });
    expect(post).toHaveBeenCalledTimes(3);
  });

  it("t1131 finding 16: keeps going when the server returns fewer items than asked, up to the total", async () => {
    const post = vi.fn(async (_command: string, payload: Record<string, unknown>) => {
      const offset = Number(payload.offset);
      return { ok: true, payload: { items: Array.from({ length: Math.min(50, 120 - offset) }, (_, i) => ({ id: offset + i })), page: { total: 120 } } };
    });
    const result = await readEveryPage(transport(post), "list-things", {}, "items", 100);
    expect(result.payload?.items).toHaveLength(120);
  });

  it("t1131 finding 16: a failed page fails the read instead of returning part of the list", async () => {
    const post = vi.fn()
      .mockResolvedValueOnce({ ok: true, payload: { items: [{ id: 0 }, { id: 1 }], page: { total: 4 } } })
      .mockResolvedValueOnce({ ok: false, error: "gone" });
    const result = await readEveryPage(transport(post), "list-things", {}, "items", 2);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("gone");
    expect(result.payload).toBeUndefined();
  });

  it("ends on an empty page when no total is reported", async () => {
    const post = vi.fn()
      .mockResolvedValueOnce({ ok: true, payload: { items: [{ id: 0 }, { id: 1 }] } })
      .mockResolvedValueOnce({ ok: true, payload: { items: [] } });
    const result = await readEveryPage(transport(post), "list-things", {}, "items", 2);
    expect(result.payload?.items).toHaveLength(2);
    expect(post).toHaveBeenCalledTimes(2);
  });
});
