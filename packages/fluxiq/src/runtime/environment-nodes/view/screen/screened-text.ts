import { automationStudioWithoutCardNumbers, screenAutomationStudioLlmEvidence } from "../../../llm/harness/index.ts";
import { ENVIRONMENT_VIEW_WITHHELD_VALUE } from "./withheld-value.ts";

/**
 * One shown string as the model may read it. A card number in it is replaced
 * where it stands (`automationStudioWithoutCardNumbers`), so the words around it
 * stay; then, when what is left is still shaped like a credential by Core's own
 * pre-send check (`screenAutomationStudioLlmEvidence`), the whole string is
 * replaced. Either way it costs that one value: a single token-shaped string in
 * a view never makes Core's pre-send screen refuse the whole request.
 */
export function screenedEnvironmentViewText(text: string): string {
  const cardless = automationStudioWithoutCardNumbers(text, ENVIRONMENT_VIEW_WITHHELD_VALUE);
  return screenAutomationStudioLlmEvidence(cardless, []).secretShaped ? ENVIRONMENT_VIEW_WITHHELD_VALUE : cardless;
}
