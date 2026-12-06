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
export function automationStudioAnthropicCacheTailView(
  prepared: AutomationStudioAnthropicPreparedRequest,
  options: { pinView?: boolean; recordPinned?: () => void } = {}
): AutomationStudioAnthropicPreparedRequest {
  const wire = JSON.parse(prepared.body) as Record<string, unknown>;
  const messages = Array.isArray(wire.messages) ? wire.messages : undefined;
  const first = messages?.[0];
  if (!isRecord(first) || !Array.isArray(first.content)) return prepared;
  const blocks = first.content as Array<Record<string, unknown>>;
  if (blocks.length < 3) return prepared;
  const viewIndex = blocks.findIndex((block) => typeof block.text === "string" && block.text.includes(CURRENT_VIEW_TOKEN));
  if (viewIndex < 1 || viewIndex >= blocks.length - 1) return prepared;
  const totalMarks = markedBreakpoints(wire);
  // Preserve cold requests that already fill all 4 slots via >=20 settled entries unless this attempt already pinned `core.current_view`.
  if (options.pinView !== true && totalMarks >= ANTHROPIC_CACHE_BREAKPOINTS) return prepared;
  const head = blocks[0]!;
  const entries = blocks.slice(1, -1);
  const tail = blocks[blocks.length - 1]!;
  const viewEntryIndex = viewIndex - 1;
  const viewBlock = entries[viewEntryIndex]!;
  if (typeof viewBlock.text !== "string") return prepared;

  const entryMarksBefore = entries.filter((entry) => entry.cache_control !== undefined).length;
  const outerMarks = totalMarks - entryMarksBefore;
  const entrySlots = ANTHROPIC_CACHE_BREAKPOINTS - outerMarks;
  if (entrySlots <= 0) return prepared;

  const lastSettledEntry = entries.map((entry, index) => (index < viewEntryIndex && entry.cache_control !== undefined)).lastIndexOf(true);
  const movedEntries = [viewBlock, ...entries.filter((_, index) => index !== viewEntryIndex)];
  const settledIndexAfter = lastSettledEntry >= 0 ? lastSettledEntry + 1 : -1;

  const markedEntries = movedEntries.map((entry, index) => {
    const raw = typeof entry.text === "string" ? entry.text : "";
    const stripped = raw.replace(/^,/u, "");
    const text = index === 0 ? stripped : `,${stripped}`;
    const { cache_control: _dropped, ...rest } = entry;
    const mark = index === 0 || (settledIndexAfter > 0 && index === settledIndexAfter && entrySlots >= 2);
    return { ...rest, text, ...(mark ? { cache_control: { type: "ephemeral" } } : {}) };
  });

  options.recordPinned?.();
  const markedBlocks = [head, ...markedEntries, tail];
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
