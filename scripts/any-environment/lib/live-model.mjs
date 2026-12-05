// The live model: Core's own model setup, given only the key and the model name.
//
// Under `fluxiq dev` Core takes a model key from the panel's Secret Keys, and a harness has no
// panel. So the host binds Core's model setup for one model on one key
// (`automationStudioKeyedProviderResolution`, the same setup the session-key resolver gives any
// client on a person's key) and answers its one question, "what is the key for this call?", from
// `CLAUDE_API_KEY` in the engine process's environment. Everything else -- the provider, its
// window, the reply reserve, the timeout, and above all a run's money and its caching -- is Core's,
// so a harness run tests what a developer gets (user, 2026-12-04: "caching and all this other stuff
// needs to work as part of fluxiq CORE. The user shouldnt have to worry about any of this.").
// The key is read when a call is about to be sent and handed to the provider. It is never written,
// logged, told to the harness or put on a command line, and a request whose own body holds it is
// refused before it is sent.

import { AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS, automationStudioKeyedProviderResolution } from "fluxiq/automation";

import { LIVE_DEFAULT_MODEL, LIVE_KEY_NAME } from "./live-guard.mjs";

/**
 * The resolver the host binds in live mode. `wrap` is put around each provider it builds, so the
 * harness counts and watches every call.
 */
export function liveResolver(wrap) {
  return (input) => {
    const named = input.modelId ?? (typeof input.metadata?.llmModel === "string" ? input.metadata.llmModel : undefined);
    const model = named ?? LIVE_DEFAULT_MODEL;
    // The key is a Claude key, so the model is one of Core's Claude models.
    if (!AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS[model]) throw new Error(`A live run takes one of Core's Anthropic models (${Object.keys(AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS).join(", ")}), not "${model}".`);
    const resolution = automationStudioKeyedProviderResolution({
      model,
      secretReferenceId: "secret:any-environment-live-key",
      resolveSecret: async (request) => {
        const key = process.env[LIVE_KEY_NAME];
        if (!key) throw new Error(`${LIVE_KEY_NAME} is not set in the engine's environment, so no live model call can be made.`);
        if (typeof request?.outboundBody === "string" && request.outboundBody.includes(key)) throw new Error("The model request holds the key itself, so it was not sent.");
        return key;
      }
    });
    return { ...resolution, provider: wrap(resolution.provider) };
  };
}
