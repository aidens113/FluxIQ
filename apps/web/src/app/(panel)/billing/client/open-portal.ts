const PORTAL_PATH = "/api/platform/v1/commerce/portal";

/** Asks the server for the billing portal's address; the sentence why not when it cannot. */
export async function openPortal(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  try {
    const response = await fetch(PORTAL_PATH, { method: "POST" });
    const body = (await response.json()) as { ok?: boolean; portal?: { url?: string }; error?: string };
    if (response.ok && body.ok === true && typeof body.portal?.url === "string") return { ok: true, url: body.portal.url };
    return { ok: false, error: body.error ?? "Billing could not be opened." };
  } catch {
    return { ok: false, error: "The server could not be reached. Try again in a moment." };
  }
}
