// What an untyped throw was, said for a person as a clause: its class and codes,
// and its screened message where the screens left one.
//
// Only a screened account is said (`../../../llm/harness/throw-screen.ts` screens
// the message): codes are closed words, and a message that could carry a
// credential, an address or a payload was dropped before it got here.

import type { AutomationStudioLlmProviderThrow } from "./read.ts";

/** `TypeError: The thing is not a function`, or as much of it as is known; nothing where nothing is. */
export function automationStudioLlmProviderThrowWords(account: AutomationStudioLlmProviderThrow | undefined): string | undefined {
  if (!account) return undefined;
  const named = [account.errorClass ?? account.causeClass, account.errorCode, account.causeCode].filter((part): part is string => part !== undefined);
  const what = [...new Set(named)].join(", ");
  const message = account.message?.replace(/\s+/gu, " ").replace(/\s*\u2014\s*/gu, ", ").trim().replace(/[.\s]+$/u, "");
  const words = [what, message].filter((part): part is string => Boolean(part)).join(": ");
  return words || undefined;
}
