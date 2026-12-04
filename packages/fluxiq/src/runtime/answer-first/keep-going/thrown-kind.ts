// What a thrown error says about the money or the model service. Read by the
// error's class, code and status, never by its message. Anything unknown is "other".
//
// `refused` is a call only a person can get past (`./refused-request.ts`, t1100,
// t1131): it is never `silent`, so it is never waited on. `silent` is the model
// service not answering this time, whichever way it was thrown: a provider error,
// or the build failure projected from one.

import { AutomationStudioLlmBuildPurseRefused } from "../../llm/build-purse/index.ts";
import { automationStudioLlmProviderFailureKind } from "../../models/failures/index.ts";
import { automationStudioAnswerFirstProviderFailure } from "./provider-failure.ts";

const BALANCE_CODE = "llm.provider_balance_exhausted";

export function automationStudioAnswerFirstThrownKind(error: unknown): "purse" | "empty_balance" | "silent" | "refused" | "other" {
  if (error instanceof AutomationStudioLlmBuildPurseRefused) return "purse";
  const failure = automationStudioAnswerFirstProviderFailure(error);
  if (!failure) return "other";
  if (failure.code === BALANCE_CODE) return "empty_balance";
  const kind = automationStudioLlmProviderFailureKind(failure);
  return kind === "person" ? "refused" : kind === "service" ? "silent" : "other";
}
