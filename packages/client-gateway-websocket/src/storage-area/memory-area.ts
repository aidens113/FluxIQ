// A storage area that lives as long as the process holding it: the stand-in
// for a client without session storage, which still answers a repeated command
// id but cannot report a command a restarted client lost. Tests share one
// across two "clients" to stand for session storage surviving a restart.

import { jsonCopy } from "@fluxiq/contracts/core";
import type { ClientGatewayStorageArea } from "./area.ts";

/** A memory area; every value is copied on the way in, so a caller's later change never reaches it. */
export function clientGatewayMemoryArea(): ClientGatewayStorageArea {
  const items = new Map<string, unknown>();
  return {
    get: async (keys) => {
      if (keys === null) return Object.fromEntries(items);
      const found: Record<string, unknown> = {};
      for (const key of keys) if (items.has(key)) found[key] = items.get(key);
      return found;
    },
    set: async (values) => {
      for (const [key, value] of Object.entries(values)) items.set(key, jsonCopy(value));
    },
    remove: async (keys) => {
      for (const key of typeof keys === "string" ? [keys] : keys) items.delete(key);
    }
  };
}
