/** What a person must connect, from the answer of an attempt that waits for a client (`./answer-to-connect.ts`); nothing from any other. */
export function automationStudioAnswerFirstConnectOfAnswer(answer: object | undefined): string | undefined {
  const words = (answer as { clientToConnect?: unknown } | undefined)?.clientToConnect;
  return typeof words === "string" && words.trim() ? words : undefined;
}
