import type { SettingDefinition } from "@fluxiq/contracts/settings";

/** Closed string enum schema for server-only settings (`packages/fluxiq` has no zod dependency of its own). */
export function serverEnumSchema<const T extends readonly [string, ...string[]]>(values: T): SettingDefinition<T[number]>["schema"] {
  const allowed = new Set<string>(values);
  const schema = {
    _def: { typeName: "ZodEnum", values: [...values] },
    safeParse(value: unknown) {
      if (typeof value === "string" && allowed.has(value)) return { success: true, data: value };
      return { success: false, error: { issues: [{ path: [], code: "invalid_enum_value", options: [...values], received: value, message: "Invalid enum value" }] } };
    }
  };
  return schema as unknown as SettingDefinition<T[number]>["schema"];
}
