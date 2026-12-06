import { AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL, automationStudioLlmNamedDefaultModel } from "../../models/catalog/index.ts";

/**
 * The model a task starts on when it names none (user, 2026-11-20: "its just the model we start with"; t983).
 * An explicitly configured `model` setting (from the run or server settings layer) wins; otherwise
 * the task's own provider's default, so a Flow that names only DeepSeek runs DeepSeek's model, and
 * anything else starts on Haiku. The build, its repairs and its judge all ask here, so they can
 * never resolve different models for one task.
 */
export function automationStudioLlmStartingModelId(providerId: unknown): string {
  const named = automationStudioLlmNamedDefaultModel();
  if (named !== undefined) return named;
  return providerId === "deepseek" ? "deepseek-flash" : AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL;
}
