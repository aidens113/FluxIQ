import type { SettingDefinition } from "@fluxiq/contracts/settings";

/** Non-empty text schema for server-only settings (`packages/fluxiq` has no zod dependency of its own). */
export function serverStringSchema(): SettingDefinition<string>["schema"] {
  const schema = {
    _def: { typeName: "ZodString", checks: [{ kind: "min", value: 1 }] },
    safeParse(value: unknown) {
      if (typeof value !== "string") {
        return { success: false, error: { issues: [{ path: [], code: "invalid_type", expected: "string", received: typeof value, message: "Expected string" }] } };
      }
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        return { success: false, error: { issues: [{ path: [], code: "too_small", type: "string", inclusive: true, message: "String must contain at least 1 character(s)" }] } };
      }
      return { success: true, data: trimmed };
    }
  };
  return schema as unknown as SettingDefinition<string>["schema"];
}
