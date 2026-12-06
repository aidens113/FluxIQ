import { estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../models/limits/index.ts";
import { isRecord } from "../provider-transport/index.ts";
import type { AutomationStudioAnthropicPreparedRequest } from "./request.ts";

// Anthropic's prompt-caching protocol allows at most four breakpoints across tools, system, and messages.
const ANTHROPIC_CACHE_BREAKPOINTS = 4;
const CURRENT_VIEW_TOKEN = "\"toolId\":\"core.current_view\"";

/**
 * Places `core.current_view` directly after the cached `head` block (before growing settled entries)
 * and marks it ephemeral so unchanged views stay cache-hit across decisions and judge continuations,
 * without ever exceeding Anthropic's four-breakpoint protocol limit.
 */
/**
 * Give `core.current_view` a spare breakpoint IN PLACE after append-only
 * settled history so a large live view is still cached for a continuing judge
 * (`./continuation.ts`), never moving `core.current_view` ahead of settled
 * history (moving a mutating block to index 1 invalidated every following
 * history block on every tool call) and never exceeding Anthropic's 4-breakpoint limit.
 */
export function automationStudioAnthropicCacheTailView(
  prepared: AutomationStudioAnthropicPreparedRequest
): AutomationStudioAnthropicPreparedRequest {
  const wire = JSON.parse(prepared.body) as Record<string, unknown>;
  const messages = Array.isArray(wire.messages) ? wire.messages : undefined;
  const first = messages?.[0];
  if (!isRecord(first) || !Array.isArray(first.content)) return prepared;
  const blocks = first.content as Array<Record<string, unknown>>;
  if (blocks.length < 3) return prepared;
  const viewIndex = blocks.findIndex((block) => typeof block.text === "string" && block.text.includes(CURRENT_VIEW_TOKEN));
  if (viewIndex < 1 || viewIndex >= blocks.length - 1) return prepared;
  const viewBlock = blocks[viewIndex]!;
  if (typeof viewBlock.text !== "string" || viewBlock.cache_control !== undefined) return prepared;
  if (markedBreakpoints(wire) >= ANTHROPIC_CACHE_BREAKPOINTS) return prepared;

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
