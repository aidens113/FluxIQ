import type { ApiResponse, JsonObject } from "../../programs/program-api";
import type { ProgramCommandTransport } from "./program-transport";

type Listing = Record<string, unknown> & { page?: Record<string, unknown> & { total?: number } };

/**
 * Every item of one list command, read page by page until the list ends (t1131
 * finding 16): a picker or a comparison that needs the whole list never stops at
 * the first page. A page that fails fails the read, so a partial list is never
 * taken for the whole one. The list ends at the reported total (or, with no
 * total, at a short page) or at an empty page; each page moves the offset on by
 * the items it returned, so every read makes progress.
 */
export async function readEveryPage<T = any>(
  api: ProgramCommandTransport,
  command: string,
  payload: JsonObject,
  itemsKey: string,
  pageSize: number
): Promise<ApiResponse<Record<string, T[]>>> {
  const all: T[] = [];
  for (;;) {
    const result: ApiResponse<Listing> = await api.post<Listing>(command, { ...payload, limit: pageSize, offset: all.length });
    if (!result.ok) {
      const { payload: _partial, ...failure } = result;
      return failure;
    }
    const items = (result.payload?.[itemsKey] ?? result.payload?.page?.[itemsKey] ?? []) as T[];
    all.push(...items);
    const total = result.payload?.page?.total;
    const ended = typeof total === "number" ? all.length >= total : items.length < pageSize;
    if (items.length === 0 || ended) return { ok: true, payload: { [itemsKey]: all } };
  }
}
