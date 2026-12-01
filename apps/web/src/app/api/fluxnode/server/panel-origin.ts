/**
 * The panel's own origin, the one a call made with its sign-in may come from: the
 * configured public origin on a public server; on a local install, the address the
 * request names itself, so `localhost` and `127.0.0.1` both work, which is how the
 * panel's cross-site guard reads a local install (`lib/request-guard`).
 */
export function fluxNodePanelOrigin(request: Request, settings: { public: boolean; publicOrigin: string }): string {
  if (settings.public) return new URL(settings.publicOrigin).origin;
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const origin = request.headers.get("origin");
  // A local install answers wherever it is reached: the Origin passes when it names this very host, whatever its scheme.
  if (origin !== null && hostOf(origin) === host) return origin;
  return `${url.protocol}//${host}`;
}

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}
