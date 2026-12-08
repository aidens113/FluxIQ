import type { SettingDefinition } from "@fluxiq/contracts/settings";

/** An https address, or a path on the panel's own origin that starts with a single "/". */
const LOGO = /^(https:\/\/[^\s\\]+|\/(?![/\\])[^\s\\]*)$/u;

const PROBLEM = "must be an https address, or a path on this panel that starts with a single / (for example /logo.svg). Other kinds of address are refused.";

/** The panel's logo address: https, or the panel's own origin. Anything else (http, data:, javascript:, a protocol-relative address) is refused. */
export function panelLogoSchema(): SettingDefinition<string>["schema"] {
  const schema = {
    _def: { typeName: "ZodString", checks: [{ kind: "min", value: 1 }, { kind: "regex", regex: LOGO }] },
    safeParse(value: unknown) {
      if (typeof value !== "string") {
        return { success: false, error: { issues: [{ path: [], code: "invalid_type", expected: "string", received: typeof value, message: "Expected string" }] } };
      }
      const trimmed = value.trim();
      if (!LOGO.test(trimmed)) {
        return { success: false, error: { issues: [{ path: [], code: "invalid_string", validation: "regex", message: PROBLEM }] } };
      }
      return { success: true, data: trimmed };
    }
  };
  return schema as unknown as SettingDefinition<string>["schema"];
}
