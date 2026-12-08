import type { PanelPage } from "../../../features/panel-shell/context";

/** The pages that exist only on a hosted deployment: each shows only when its feature is on (`hostedPagesOn`). */
export const HOSTED_PAGES: readonly PanelPage[] = ["cloud", "billing"];
