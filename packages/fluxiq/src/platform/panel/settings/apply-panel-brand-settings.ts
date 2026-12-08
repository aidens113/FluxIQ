import type { PanelBranding } from "../brand/index.ts";
import type { PanelSettings } from "./types.ts";

/**
 * The panel's branding with the settings' brand laid over it: a name, logo or accent a setting gives replaces the
 * registered product's (or stock FluxIQ's), and one it leaves unset leaves that alone. The accent sets the package's
 * `--color-*` tokens, as a product's own accent does.
 */
export function applyPanelBrandSettings(branding: PanelBranding, brand: PanelSettings["brand"]): PanelBranding {
  const name = brand.name.value;
  const logo = brand.logo.value;
  const accent = brand.accent.value;
  return {
    ...branding,
    ...(name === undefined ? {} : { name, shortName: name }),
    ...(logo === undefined ? {} : { logoUrl: logo }),
    ...(accent === undefined ? {} : { style: { ...branding.style, "--color-primary": accent, "--color-primary-hover": accent, "--color-focus": accent } })
  };
}
