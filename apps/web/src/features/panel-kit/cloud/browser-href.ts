/** A cloud browser's live view: `/cloud/browsers/<environmentId>`. */
export function cloudBrowserHref(environmentId: string): string {
  return `/cloud/browsers/${encodeURIComponent(environmentId)}`;
}
