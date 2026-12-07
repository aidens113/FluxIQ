"use client";

import { StatusChip } from "../status/StatusChip";
import { CLOUD_BROWSER_STATUS_WORDS, type CloudBrowserStatus } from "./cloud-browser-status";

/** A cloud browser's state, worded the same everywhere. */
export function CloudBrowserBadge(props: { status: CloudBrowserStatus }) {
  const words = CLOUD_BROWSER_STATUS_WORDS[props.status];
  return <StatusChip tone={words.tone} label={words.label} title={`Cloud browser: ${words.label}`} />;
}
