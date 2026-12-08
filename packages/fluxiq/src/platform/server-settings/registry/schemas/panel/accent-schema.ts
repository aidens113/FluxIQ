import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { PANEL_BRAND_SURFACES, checkPanelBrandContrast, contrastRatio } from "../../../../panel/brand/index.ts";

const HEX = /^#[0-9a-fA-F]{6}$/u;

/** The panel's accent colour: a six-digit hex colour that passes the panel's own contrast check (the check a product's brand passes). */
export function panelAccentSchema(): SettingDefinition<string>["schema"] {
  const schema = {
    _def: { typeName: "ZodString", checks: [{ kind: "min", value: 1 }, { kind: "regex", regex: HEX }] },
    safeParse(value: unknown) {
      if (typeof value !== "string") {
        return { success: false, error: { issues: [{ path: [], code: "invalid_type", expected: "string", received: typeof value, message: "Expected string" }] } };
      }
      const colour = value.trim().toLowerCase();
      if (!HEX.test(colour)) {
        return { success: false, error: { issues: [{ path: [], code: "invalid_string", validation: "regex", message: "must be a six-digit hex colour such as #0b5cad." }] } };
      }
      const accent = { primary: colour, primaryHover: colour, focus: colour };
      const checked = checkPanelBrandContrast({ id: "panel-setting", name: "Panel", shortName: "Panel", brand: { light: accent } });
      if (!checked.ok) {
        const ratio = contrastRatio(colour, PANEL_BRAND_SURFACES.light.surface).toFixed(1);
        return { success: false, error: { issues: [{ path: [], code: "invalid_string", validation: "regex", message: `is too light to read on the panel: its contrast against white is ${ratio} to 1 and at least 4.5 to 1 is needed. Choose a darker colour.` }] } };
      }
      return { success: true, data: colour };
    }
  };
  return schema as unknown as SettingDefinition<string>["schema"];
}
