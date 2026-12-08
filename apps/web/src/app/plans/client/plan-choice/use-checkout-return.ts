"use client";

import { useEffect, useState } from "react";

/** What the return from Checkout says (`?checkout=success` or `cancel`), read once and then cleared from the address. */
export function useCheckoutReturn(): "success" | "cancel" | null {
  const [returned, setReturned] = useState<"success" | "cancel" | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const value = url.searchParams.get("checkout");
    if (value === "success" || value === "cancel") setReturned(value);
    if (value !== null) {
      url.searchParams.delete("checkout");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  return returned;
}
