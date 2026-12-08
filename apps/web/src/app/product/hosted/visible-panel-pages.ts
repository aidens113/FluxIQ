import type { PanelPage } from "../../../features/panel-shell/context";
import { HOSTED_PAGES } from "./hosted-pages";
import { hostedPagesOn } from "./hosted-pages-on";

/** The preset's pages that this deployment may show: a hosted page only when its feature is on. */
export function visiblePanelPages(presetPages: readonly PanelPage[], env: Readonly<Record<string, string | undefined>>): readonly PanelPage[] {
  const on = hostedPagesOn(env);
  return presetPages.filter((page) => !HOSTED_PAGES.includes(page) || on.includes(page));
}
