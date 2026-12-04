import { createHash } from "node:crypto";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmDomainSystemInstructions } from "../../../runtime/llm/index.ts";

/**
 * The environment's own guidance as Core's domain system instructions: how its
 * actions are run (each is a node of the library, run with `core.run_node`),
 * which of them run on any node shown and which must say what they would
 * lastingly do (neither is on a node's own line), then its instructions, then
 * its examples. The version is the environment id
 * and a digest of the text, so a changed text is a new version. Core checks the
 * text's length and characters when the runtime is bound.
 */
export function environmentSystemInstructions(environment: Environment): AutomationStudioLlmDomainSystemInstructions {
  const examples = environment.guidance.examples ?? [];
  const running = `${environment.title} is acted on through nodes of the library named ${environment.id}.<action>: run one with ${AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID}, giving its own parameters. A parameter that names a ${environment.words.node} takes its id exactly as the ${environment.words.view} shows it.`;
  const named = (which: (action: Environment["actions"][string]) => boolean): string => Object.entries(environment.actions).filter(([, action]) => which(action)).map(([name]) => `${environment.id}.${name}`).join(", ");
  const anywhere = named((action) => action.offeredOn === "shown");
  const declaring = named((action) => action.consequences !== undefined);
  const rules = [
    ...(anywhere ? [`Run on any ${environment.words.node} the ${environment.words.view} shows, though its line does not list them: ${anywhere}.`] : []),
    ...(declaring ? [`Always give consequences, [] when it would leave nothing behind: ${declaring}.`] : [])
  ];
  const text = [running, ...rules, environment.guidance.instructions.trim(), ...(examples.length ? ["Examples:", ...examples.map((example) => `- ${example.trim()}`)] : [])].join("\n");
  const digest = createHash("sha256").update(text).digest("hex").slice(0, 12);
  return { version: `${environment.id.slice(0, 50)}.${digest}`, text };
}
