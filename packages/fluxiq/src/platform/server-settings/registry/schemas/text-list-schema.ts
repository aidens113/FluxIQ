import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverStringSchema } from "./text-schema.ts";

/** List of non-empty strings schema for server-only settings (`packages/fluxiq` has no zod dependency of its own). */
export function serverStringListSchema(): SettingDefinition<string[]>["schema"] {
  const item = serverStringSchema();
  const schema = {
    _def: { typeName: "ZodArray", type: item, minLength: null, maxLength: null },
    safeParse(value: unknown) {
      if (!Array.isArray(value)) {
        return { success: false, error: { issues: [{ path: [], code: "invalid_type", expected: "array", received: typeof value, message: "Expected array" }] } };
      }
      const data: string[] = [];
      const issues: { path: (string | number)[]; code: string; message: string; [key: string]: unknown }[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const parsed = item.safeParse(value[index]);
        if (parsed.success) data.push(parsed.data);
        else {
          for (const issue of parsed.error.issues) issues.push({ ...issue, path: [index, ...issue.path] });
        }
      }
      if (issues.length > 0) return { success: false, error: { issues } };
      return { success: true, data };
    }
  };
  return schema as unknown as SettingDefinition<string[]>["schema"];
}
