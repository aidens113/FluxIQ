import type { SettingDefinition } from "@fluxiq/contracts/settings";

/** Whole-number schema with inclusive lower bound and optional inclusive upper bound for server-only settings. */
export function serverIntSchema(min: number, max?: number): SettingDefinition<number>["schema"] {
  const checks = [
    { kind: "int" },
    { kind: "min", value: min, inclusive: true },
    ...(max === undefined ? [] : [{ kind: "max", value: max, inclusive: true }])
  ];
  const schema = {
    _def: { typeName: "ZodNumber", checks },
    safeParse(value: unknown) {
      if (typeof value !== "number" || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
        return { success: false, error: { issues: [{ path: [], code: "invalid_type", expected: "integer", received: typeof value, message: "Expected integer" }] } };
      }
      if (value < min) {
        return { success: false, error: { issues: [{ path: [], code: "too_small", type: "number", minimum: min, inclusive: true, message: `Number must be greater than or equal to ${min}` }] } };
      }
      if (max !== undefined && value > max) {
        return { success: false, error: { issues: [{ path: [], code: "too_big", type: "number", maximum: max, inclusive: true, message: `Number must be less than or equal to ${max}` }] } };
      }
      return { success: true, data: value };
    }
  };
  return schema as unknown as SettingDefinition<number>["schema"];
}
