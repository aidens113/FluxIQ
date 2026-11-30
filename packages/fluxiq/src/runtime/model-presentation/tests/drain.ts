import { expect } from "vitest";
import { serializeAutomationStudioRecordJson } from "@fluxiq/contracts/records";
import type { ModelJsonPresenter, ModelPresentationAuthority, ModelPresentationMode, ModelPresentationResult, ModelPresentationShown } from "../index.ts";

/** Freeze a JSON tree iteratively through own data descriptors (test data only). */
export function deepFreeze<T>(value: T): T {
  const pending: unknown[] = [value];
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== "object" || Object.isFrozen(current)) continue;
    for (const key of Object.keys(current)) pending.push(Object.getOwnPropertyDescriptor(current, key)!.value);
    Object.freeze(current);
  }
  return value;
}

export function canonical(value: unknown): string {
  return serializeAutomationStudioRecordJson(value, true);
}

/** Every encoded response is exactly what it claims and fits the estimated allowance. */
export function expectHonest(result: ModelPresentationResult, allowanceTokens: number): void {
  expect(result.encodedBytes).toBe(Buffer.byteLength(result.text, "utf8"));
  expect(result.asStringBytes).toBe(Buffer.byteLength(JSON.stringify(result.text), "utf8"));
  expect(result.estimatedTokens).toBe(Math.ceil(result.encodedBytes / 3));
  expect(result.estimate).toEqual({ method: "utf8-bytes/3", estimated: true });
  const parsed = JSON.parse(result.text) as Record<string, unknown>;
  expect(parsed.presentation).toBe(result.status);
  if (result.status === "shown") {
    expect(result.estimatedTokens).toBeLessThanOrEqual(allowanceTokens);
    expect(result.encodedBytes).toBeLessThanOrEqual(allowanceTokens * 3);
    expect((parsed.estimate as { tokens: number }).tokens).toBeGreaterThanOrEqual(result.estimatedTokens);
  }
}

export type Drained = { pages: ModelPresentationShown[]; json: string; records: Map<number, string>; children: unknown[] };

/** Follow a cursor chain to its end, checking every page advances, and rebuild what it showed. */
export async function drain(presenter: ModelJsonPresenter, authority: ModelPresentationAuthority, handle: string, mode: ModelPresentationMode, pointer: string, allowanceTokens: number): Promise<Drained> {
  const drained: Drained = { pages: [], json: "", records: new Map(), children: [] };
  let cursor: string | undefined;
  for (;;) {
    const result = await presenter.present(authority, cursor === undefined ? { handle, mode, pointer } : { handle, cursor }, { allowanceTokens });
    expectHonest(result, allowanceTokens);
    if (result.status !== "shown") throw new Error(`drain stopped: ${result.status} ${result.status === "refused" ? result.reason : result.minimumEstimatedTokens}`);
    const body = JSON.parse(result.text) as { json?: string; records?: { index: number; value?: unknown; fragment?: string }[]; children?: unknown[] };
    let shown = 0;
    if (mode === "json") {
      drained.json += body.json!;
      shown += body.json!.length;
    }
    for (const entry of body.records ?? []) {
      const text = entry.fragment ?? canonical(entry.value);
      drained.records.set(entry.index, (drained.records.get(entry.index) ?? "") + text);
      shown += text.length;
    }
    drained.children.push(...(body.children ?? []));
    shown += body.children?.length ?? 0;
    expect(result.complete || shown > 0).toBe(true);
    drained.pages.push(result);
    if (result.complete) {
      expect(result.next).toBeNull();
      expect(result.coverage.endIndexExclusive).toBe(result.coverage.total);
      return drained;
    }
    expect(typeof result.next).toBe("string");
    cursor = result.next!;
  }
}
