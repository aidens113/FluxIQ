"use client";

import { useEffect, useState } from "react";

let known: Promise<boolean> | undefined;

/** Reads the server's discovery answer once per page load; any failure reads as "not available". */
function readCloudBrowsersAvailable(): Promise<boolean> {
  known ??= fetch("/.well-known/fluxiq", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : undefined))
    .then((document: unknown) => typeof document === "object" && document !== null && (document as { cloudEnvironments?: unknown }).cloudEnvironments === true)
    .catch(() => false);
  return known;
}

/** True when this server can run Flows on cloud browsers (discovery's `cloudEnvironments`, I-CLOUD-CAP). False until known. */
export function useCloudBrowsersAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void readCloudBrowsersAvailable().then((value) => { if (live) setAvailable(value); });
    return () => { live = false; };
  }, []);
  return available;
}
