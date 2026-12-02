// What a client says about where and for whom a run happens (t1114). None of it is part of
// the spec's hash: it changes how a run is hosted, not what the FluxNode is.

import { z } from "zod";
import { fluxNodeFieldSchemas } from "../fields/index.ts";
import { jsonValueSchema } from "../json/index.ts";
import { fluxIQClientSettingsSchema } from "../../connection/index.ts";

/**
 * - `home`: the project the Flow lives in; absent, the owner project "FluxNodes";
 * - `flowId`: an existing Flow in `home` the run's FluxNode is bound to, so a Flow made elsewhere (the panel's) runs as
 *   itself and says from then on which FluxNode it is; needs `home`;
 * - `conversationId`: the chat thread the run belongs to;
 * - `confirmActs`: `at_start` asks the one permission question when the run starts;
 * - `evidence`: recordings linked to the goal, 1 to 20;
 * - `processing`: the client's data-processing description, passed through;
 * - `interpretationSpend`: what the client already spent interpreting the request, folded into the purse;
 * - `taskIdentity`: `words` keys the task by its words and origin, `spec` by the spec;
 * - `clientSessionId`: the connected client the run acts in;
 * - `humanness`: 0 to 100, the client's starting level (the `startingHumanness` setting at the client layer); absent, the person's stored level;
 * - `clientSettings`: the client's own values for any behaviour setting a client may set (`fluxIQClientSettingsSchema`); absent, lower levels decide.
 */
export const fluxNodeRunContextSchema = z
  .object({
    home: z.object({ projectId: fluxNodeFieldSchemas.id }).strict().optional(),
    flowId: fluxNodeFieldSchemas.id.optional(),
    conversationId: fluxNodeFieldSchemas.id.optional(),
    confirmActs: z.literal("at_start").optional(),
    evidence: z.object({ recordingIds: z.array(fluxNodeFieldSchemas.id).min(1).max(20) }).strict().optional(),
    processing: jsonValueSchema.optional(),
    interpretationSpend: z.object({ usd: fluxNodeFieldSchemas.usd, calls: fluxNodeFieldSchemas.count }).strict().optional(),
    taskIdentity: z.enum(["spec", "words"]).optional(),
    clientSessionId: fluxNodeFieldSchemas.id.optional(),
    humanness: z.number().min(0).max(100).optional(),
    clientSettings: fluxIQClientSettingsSchema.optional()
  })
  .strict();

export type FluxNodeRunContext = z.infer<typeof fluxNodeRunContextSchema>;
