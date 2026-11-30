import { randomBytes } from "node:crypto";
import type { ModelPresentationAuthority } from "../types.ts";

export type ModelPresentationLedgerMiss = "unknown" | "restarted" | "foreign_owner" | "stale_generation";

export type ModelPresentationLedger<T> = {
  /** Length of every id this ledger issues, so an envelope can reserve its room before minting. */
  readonly idLength: number;
  issue(authority: ModelPresentationAuthority, record: T): string;
  resolve(authority: ModelPresentationAuthority, id: unknown): { ok: true; record: T } | { ok: false; reason: ModelPresentationLedgerMiss };
  release(owner: object): void;
};

type Entry<T> = { owner: object; generation: object; record: T };

/**
 * Opaque ids for server-side records. An id is a lookup key only: it resolves
 * just for the same owner object under its latest generation. The first
 * authority seen with a new generation retires the owner's earlier one for good,
 * leaving its ids as tombstones that answer `stale_generation`. Ids carry a
 * per-instance tag, so one from another presenter instance (a restart) is
 * `restarted`; anything else unknown, forged or altered is `unknown`.
 */
export function createModelPresentationLedger<T>(prefix: string): ModelPresentationLedger<T> {
  if (!/^[a-z]$/u.test(prefix)) throw new Error("model_presentation.invalid_ledger_prefix");
  const instance = randomBytes(6).toString("base64url");
  const shape = new RegExp(`^${prefix}([A-Za-z0-9_-]{8})\\.[A-Za-z0-9_-]{16}$`, "u");
  const live = new Map<string, Entry<T>>();
  const tombstones = new Map<string, object>();
  const owned = new Map<object, Set<string>>();
  const latest = new WeakMap<object, object>();
  const retired = new WeakSet<object>();

  const observe = (authority: ModelPresentationAuthority): boolean => {
    if (retired.has(authority.generation)) return false;
    const current = latest.get(authority.owner);
    if (current === authority.generation) return true;
    if (current !== undefined) {
      retired.add(current);
      for (const id of owned.get(authority.owner) ?? []) {
        const entry = live.get(id);
        if (entry?.generation !== current) continue;
        live.delete(id);
        tombstones.set(id, authority.owner);
      }
    }
    latest.set(authority.owner, authority.generation);
    return true;
  };

  return {
    idLength: prefix.length + 8 + 1 + 16,
    issue(authority, record) {
      if (!observe(authority)) throw new Error("model_presentation.stale_authority");
      const id = `${prefix}${instance}.${randomBytes(12).toString("base64url")}`;
      live.set(id, { owner: authority.owner, generation: authority.generation, record });
      const ids = owned.get(authority.owner) ?? new Set<string>();
      ids.add(id);
      owned.set(authority.owner, ids);
      return id;
    },
    resolve(authority, id) {
      if (typeof id !== "string") return { ok: false, reason: "unknown" };
      const matched = shape.exec(id);
      if (!matched) return { ok: false, reason: "unknown" };
      if (matched[1] !== instance) return { ok: false, reason: "restarted" };
      const current = observe(authority);
      const entry = live.get(id);
      if (entry) {
        if (entry.owner !== authority.owner) return { ok: false, reason: "foreign_owner" };
        if (!current || entry.generation !== authority.generation) return { ok: false, reason: "stale_generation" };
        return { ok: true, record: entry.record };
      }
      const buried = tombstones.get(id);
      if (buried === undefined) return { ok: false, reason: "unknown" };
      return { ok: false, reason: buried === authority.owner ? "stale_generation" : "foreign_owner" };
    },
    release(owner) {
      for (const id of owned.get(owner) ?? []) {
        live.delete(id);
        tombstones.delete(id);
      }
      owned.delete(owner);
      latest.delete(owner);
    }
  };
}
