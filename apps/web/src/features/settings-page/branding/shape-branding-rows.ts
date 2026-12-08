import type { EngineSettingItem } from "../engine-settings";
import { BRANDING_FIELDS, type BrandingField } from "./branding-fields";
import { describeSettingSource } from "./describe-setting-source";

/** One branding setting as the page shows it: the value in use, where it came from, and the workspace's own value, if any. */
export type BrandingRow = {
  readonly field: BrandingField;
  /** The value in use; empty when nothing sets one (the product's own stands). */
  readonly effective: string;
  /** Where the value in use came from, in words. */
  readonly source: string;
  /** What the workspace itself set; empty when it set nothing. */
  readonly workspaceValue: string;
  /** What Core says stands when nothing is set, when it has no value. */
  readonly fallback: string | undefined;
};

/** The branding rows from the panel's settings items, in the page's order; a setting the server did not send is left out. */
export function shapeBrandingRows(items: readonly EngineSettingItem[]): readonly BrandingRow[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  return BRANDING_FIELDS.flatMap((field) => {
    const item = byKey.get(field.key);
    if (item === undefined) return [];
    const text = (value: unknown): string => (typeof value === "string" ? value : "");
    return [{
      field,
      effective: text(item.value),
      source: describeSettingSource(item.setBy, item.from ?? item.serverFrom),
      workspaceValue: text(item.workspaceValue),
      fallback: item.derivedDefault
    }];
  });
}
