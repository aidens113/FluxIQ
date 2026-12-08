import type { StatusTone } from "../../../../../features/panel-kit";
import type { HostRow } from "./types";

export type HostStatus = "online" | "reconnecting" | "offline" | "suspect" | "draining" | "joining" | "needs update";

export const HOST_STATUSES: readonly HostStatus[] = ["online", "reconnecting", "offline", "suspect", "draining", "joining", "needs update"];

/** The one status a host shows: the worst thing true of it, so a suspect or offline host is never shown as merely online. */
export function hostStatus(host: Pick<HostRow, "connection" | "draining" | "suspectReason" | "needsUpdate">): HostStatus {
  if (host.suspectReason !== null) return "suspect";
  if (host.connection === "joining") return "joining";
  if (host.connection === "offline") return "offline";
  if (host.connection === "reconnecting") return "reconnecting";
  if (host.draining) return "draining";
  return host.needsUpdate ? "needs update" : "online";
}

export function hostStatusTone(status: HostStatus): StatusTone {
  switch (status) {
    case "online": return "ok";
    case "joining": return "active";
    case "reconnecting":
    case "draining":
    case "needs update": return "warn";
    case "offline":
    case "suspect": return "danger";
  }
}
