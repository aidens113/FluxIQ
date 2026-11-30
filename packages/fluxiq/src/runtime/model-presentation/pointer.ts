import { automationStudioRecordJsonOwnData as ownData } from "@fluxiq/contracts/records";

export type ModelPresentationPointerResult = { ok: true; value: unknown } | { ok: false; reason: "pointer_invalid" | "pointer_missing" };

const INDEX = /^(?:0|[1-9][0-9]*)$/u;

function hasKey(sorted: readonly string[], key: string): boolean {
  let low = 0;
  let high = sorted.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const found = sorted[middle]!;
    if (found === key) return true;
    if (found < key) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

/**
 * Resolve an RFC 6901 pointer through own data descriptors only: `~1` is `/`,
 * `~0` is `~`, array tokens are canonical indexes (no `-`), and own keys such as
 * `__proto__` or the empty key are ordinary members. Unreadable or mutable
 * containers throw the walker's `records.*` errors for the presenter to map.
 */
export function resolveModelPresentationPointer(root: unknown, pointer: string): ModelPresentationPointerResult {
  if (pointer === "") return { ok: true, value: root };
  if (!pointer.startsWith("/") || /~(?![01])/u.test(pointer)) return { ok: false, reason: "pointer_invalid" };
  let current = root;
  for (const raw of pointer.slice(1).split("/")) {
    const token = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (typeof current !== "object" || current === null) return { ok: false, reason: "pointer_missing" };
    const opened = ownData.open(current, true);
    if (opened.array) {
      if (!INDEX.test(token) || Number(token) >= opened.length) return { ok: false, reason: "pointer_missing" };
      current = ownData.get(current, Number(token));
    } else {
      if (!hasKey(opened.keys, token)) return { ok: false, reason: "pointer_missing" };
      current = ownData.get(current, token);
    }
  }
  return { ok: true, value: current };
}
