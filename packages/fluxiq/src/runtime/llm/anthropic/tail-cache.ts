import type { AutomationStudioAnthropicPreparedRequest } from "./request.ts";

/**
 * `core.current_view` lives at the shifting tail of the evidence array and moves
 * index on subsequent turns whenever settled entries or notes are appended ahead
 * of it. Marking it ephemeral therefore creates unhit 1.25x cache writes every
 * turn while consuming the 4th Anthropic cache breakpoint slot. Leave the tail
 * `core.current_view` block unmarked so prefix breakpoints stay stable.
 */
export function automationStudioAnthropicCacheTailView(
  prepared: AutomationStudioAnthropicPreparedRequest
): AutomationStudioAnthropicPreparedRequest {
  return prepared;
}
