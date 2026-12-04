import type { ActivityDisplay, ClientGatewayActivity } from "fluxiq/ui";
import type { ChatOverlayPreference } from "./transport.ts";

/**
 * What a client knows about FluxIQ's live activity. `current` is the latest
 * event of the most recent unit of work, or null when nothing has been reported.
 * `display` is the paced status the work header shows (`display.status` is its live status line), null before the first event.
 * `recent` holds the latest events of every kind, oldest first. `history` holds
 * every event the chat tells as a step message, for all of the work each thread
 * shows (`UnitHistory`, `fluxiq/ui`), so the chat can show a whole build; a
 * client that is told it in parts puts them together before it hands the state
 * over. Absent, the chat falls back to `recent`. `live` says whether the stream
 * is reaching this client.
 */
export type ChatActivityState = {
  current: ClientGatewayActivity | null;
  display: ActivityDisplay | null;
  recent: ClientGatewayActivity[];
  history?: ClientGatewayActivity[];
  overlay: ChatOverlayPreference;
  live: boolean;
};
