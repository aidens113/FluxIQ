// One act's value witness (t772): the page it replaced values on, where that page is, and what it replaced
// there. The tracker that collected these during a candidate build went with that build (t1114 B8b).

import type { AutomationStudioSiteResetValueReplacement } from "./value-witness.ts";

/** One act's value witness: the page it replaced values on, where that page is, and what it replaced there. */
export type AutomationStudioSiteResetValueWitness = { page: string; location?: string; replaced: readonly AutomationStudioSiteResetValueReplacement[] };
