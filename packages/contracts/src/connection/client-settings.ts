// The settings a connected client holds for every run it starts (interface I-7, client
// layer). The SDK sends them on each run as the request's `context.clientSettings`; the
// server's resolver places them above the panel's and below a FluxNode's own options.

import { z } from "zod";

/**
 * - `recordings`: save each exploring or repairing attempt's recording with its Flow;
 * - `offlineEngine`: run the Flow offline against its recordings after it is drafted.
 *
 * Both are on unless something turns them off; an absent field says nothing.
 */
export type FluxIQClientSettings = { recordings?: boolean; offlineEngine?: boolean };

/** The client settings, strict. */
export const fluxIQClientSettingsSchema = z.object({ recordings: z.boolean().optional(), offlineEngine: z.boolean().optional() }).strict();
