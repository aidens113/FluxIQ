// What a person must connect, carried from the attempt to whoever started it. The build's answer type is the engine's and
// closed, so the words travel on the answer under this type and are read back here, as a setup step's do
// (`../setup/setup-needed.ts`).

import type { AutomationStudioGenerateFlowBootstrapAdaptationAnswered } from "../../flow-bootstrap-commands/index.ts";

type Answered = AutomationStudioGenerateFlowBootstrapAdaptationAnswered;

/** The answer of an attempt that waits for a client, with what its runtime says to connect. */
export function automationStudioAnswerFirstAnswerToConnect(answer: Answered, connect: string): Answered {
  return Object.assign(answer, { clientToConnect: connect });
}
