import { safeReturnTo } from "./safe-return-to";

/**
 * The two places Checkout sends a person back to: the safe `returnTo` on
 * `origin`, carrying `checkout=success` or `checkout=cancel`, replacing any
 * `checkout` the place already had.
 */
export function checkoutReturnUrls(origin: string, returnTo: unknown): { successUrl: string; cancelUrl: string } {
  const build = (outcome: "success" | "cancel") => {
    const url = new URL(safeReturnTo(returnTo), origin);
    url.searchParams.set("checkout", outcome);
    return url.toString();
  };
  return { successUrl: build("success"), cancelUrl: build("cancel") };
}
