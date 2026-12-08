export type BrandingField = {
  readonly key: "panel.preset" | "panel.brand.name" | "panel.brand.logo" | "panel.brand.accent";
  readonly label: string;
  readonly hint: string;
  /** What the control looks like. */
  readonly control: "choice" | "text" | "colour";
};

/** The settings the Branding tool shows, in the order it shows them. */
export const BRANDING_FIELDS: readonly BrandingField[] = Object.freeze([
  { key: "panel.brand.name", label: "Product name", hint: "Shown at the top of every page and on the sign-in page.", control: "text" },
  { key: "panel.brand.logo", label: "Logo", hint: "An https address, or a path on this panel such as /logo.svg.", control: "text" },
  { key: "panel.brand.accent", label: "Accent colour", hint: "Buttons and links, as a six-digit hex colour such as #0b5cad. It must read clearly on white.", control: "colour" },
  { key: "panel.preset", label: "Screens", hint: "Which screens and tools the panel shows. This only hides; what a person may do is still decided by their access.", control: "choice" }
]);

/** The presets a person may pick, in words. Ids are the panel's presets (a test keeps them equal). */
export const BRANDING_PRESET_CHOICES: readonly { readonly id: string; readonly label: string }[] = Object.freeze([
  { id: "full", label: "Everything" },
  { id: "data-collection", label: "Collecting data" },
  { id: "task-automation", label: "Automating tasks" }
]);
