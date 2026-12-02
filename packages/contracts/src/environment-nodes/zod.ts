// The zod copy FluxIQ builds environment definitions with. Import `z` from `@fluxiq/contracts/environment-nodes`, which is the only entry that exports it (`fluxiq/automation` does not), so action parameters and `environmentNodeId()` share one zod.
export { z } from "zod";
