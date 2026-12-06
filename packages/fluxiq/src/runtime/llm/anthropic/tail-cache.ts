import { estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../models/limits/index.ts";
import { isRecord } from "../provider-transport/index.ts";
import type { AutomationStudioAnthropicPreparedRequest } from "./request.ts";

// Anthropic's prompt-caching protocol allows at most four breakpoints across tools, system, and messages.
const ANTHROPIC_CACHE_BREAKPOINTS = 4;
const CURRENT_VIEW_TOKEN = "\"toolId\":\"core.current_view\"";

/**
 * Places a leftover ephemeral cache breakpoint on the `core.current_view` block in
 * evidence-loop requests when fewer than Anthropic's four breakpoints are used.
 * Continuation judges (and same-view retries) send the exact decider blocks and then
 * read that view tail from cache instead of paying uncached (or 5x long-context) rates.
 */
export function automationStudioAnthropicCacheTailView(prepared: AutomationStudioAnthropicPreparedRequest): AutomationStudioAnthropicPreparedRequest {
  const wire = JSON.parse(prepared.body) as Record<string, unknown>;
  const messages = Array.isArray(wire.messages) ? wire.messages : undefined;
  const first = messages?.[0];
  if (!isRecord(first) || !Array.isArray(first.content)) return prepared;
  const blocks = first.content as Array<Record<string, unknown>>;
  if (markedBreakpoints(wire) >= ANTHROPIC_CACHE_BREAKPOINTS) return prepared;
  const viewIndex = blocks.findIndex((block) => typeof block.text === "string" && block.text.includes(CURRENT_VIEW_TOKEN));
  if (viewIndex < 0) return prepared;
  const viewBlock = blocks[viewIndex]!;
  if (viewBlock.cache_control !== undefined || typeof viewBlock.text !== "string") return prepared;
  const lastUserMark = blocks.map((block) => block.cache_control !== undefined).lastIndexOf(true);
  if (viewIndex <= lastUserMark) return prepared;
  const markedBlocks = blocks.map((block, index) => (index === viewIndex ? { ...block, cache_control: { type: "ephemeral" } } : block));
  const updatedWire: Record<string, unknown> = { ...wire, messages: [{ ...first, content: markedBlocks }, ...messages!.slice(1)] };
  const estimatedInputBytes = Buffer.byteLength(JSON.stringify({
    tools: updatedWire.tools,
    tool_choice: updatedWire.tool_choice,
    system: updatedWire.system,
    messages: updatedWire.messages,
    output_config: updatedWire.output_config
  }), "utf8");
  return {
    ...prepared,
    body: JSON.stringify(updatedWire),
    estimatedInputBytes,
    estimatedInputTokens: estimateAutomationStudioLlmTokensFromUtf8Bytes(estimatedInputBytes) + 16
  };
}

function markedBreakpoints(wire: Record<string, unknown>): number {
  let total = 0;
  for (const field of [wire.tools, wire.system]) {
    if (!Array.isArray(field)) continue;
    for (const item of field) if (isRecord(item) && item.cache_control !== undefined) total += 1;
  }
  if (Array.isArray(wire.messages)) {
    for (const message of wire.messages) {
      if (!isRecord(message) || !Array.isArray(message.content)) continue;
      for (const block of message.content) if (isRecord(block) && block.cache_control !== undefined) total += 1;
    }
  }
  return total;
}
