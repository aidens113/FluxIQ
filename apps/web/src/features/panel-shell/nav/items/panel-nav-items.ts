import type { PanelPage } from "../../context";

export type PanelNavItem = {
  page: PanelPage;
  label: string;
  href: string;
  hint: string;
  /** Shown only when the hosted feature of the same name is on (see `app/product/hosted`). */
  hosted?: true;
  /** Further path prefixes this item is current on, besides its own `href`. */
  alsoOn?: readonly string[];
};

/** The places in the panel, in the order they are shown. */
export const PANEL_NAV_ITEMS: readonly PanelNavItem[] = [
  { page: "home", label: "Overview", href: "/", hint: "What is happening now" },
  { page: "projects", label: "Projects", href: "/projects", hint: "Create, rename and open projects" },
  { page: "flows", label: "Flows", href: "/flows", hint: "Your Flows and folders" },
  { page: "runs", label: "Runs", href: "/runs", hint: "What ran, and how it went" },
  { page: "cloud", label: "Cloud", href: "/cloud", hint: "Your cloud browsers", hosted: true },
  { page: "data", label: "Data", href: "/data", hint: "What your Flows collected" },
  { page: "chats", label: "Chats", href: "/chats", hint: "Every chat, in every project" },
  { page: "security", label: "API and access", href: "/security", hint: "API keys, sign-in, devices, people and activity" },
  { page: "billing", label: "Usage and billing", href: "/billing", hint: "What you used and what you pay", hosted: true, alsoOn: ["/usage"] },
  { page: "settings", label: "Settings", href: "/settings", hint: "AI keys, budgets and setup" }
];

const underPrefix = (pathname: string, prefix: string): boolean => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The item a path belongs to: `/flows/abc` is Flows, `/` only Overview. */
export function navItemForPath(pathname: string): PanelNavItem | undefined {
  return PANEL_NAV_ITEMS.find((item) => (item.href === "/" ? pathname === "/" : [item.href, ...(item.alsoOn ?? [])].some((prefix) => underPrefix(pathname, prefix))));
}

/** The items a deployment shows: `pages` (a preset's screens, already narrowed to the hosted features that are on) in the panel's own order. Hiding only; the routes enforce it too. */
export function navItemsForPages(pages: readonly PanelPage[]): readonly PanelNavItem[] {
  return PANEL_NAV_ITEMS.filter((item) => pages.includes(item.page));
}
