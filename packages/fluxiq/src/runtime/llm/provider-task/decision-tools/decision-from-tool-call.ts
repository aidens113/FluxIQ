// A provider's tool call read back into the evidence-decision wrapper the loop has always read (D12, t1038):
// `{ kind: "evidence_tool_decision", summary, decision: { kind, toolId?, ... } }`.
//
// The tool is found by its exact name in the offer that named it (`./decision-tools.ts`); the decision's `kind` and
// `toolId` are that tool's, and the name is the authority on them: a `kind` or `toolId` the model also wrote into the
// input is not read. Everything else of the input is the decision, moved as it came, so the reply then goes through
// exactly the reading and the checks a JSON-text decision does (`../../anthropic/task-answer.ts`, `../../decision-reading/`,
// the harness). A name the offer does not hold is said to be one, never guessed at.

import { isRecord } from "../../provider-transport/index.ts";
import type { AutomationStudioLlmDecisionFromToolCallResult, AutomationStudioLlmDecisionTool, AutomationStudioLlmDecisionToolCall, AutomationStudioLlmDecisionTools } from "./types.ts";

/** Whether the tool's own `input` property expects a JSON object that does not declare a `summary` field. */
function toolInnerInputShape(tool: AutomationStudioLlmDecisionTool): { expectsObject: boolean; declaresSummary: boolean } {
  if (tool.flattenedInputKeys !== undefined) {
    return { expectsObject: true, declaresSummary: tool.flattenedInputKeys.includes("summary") };
  }
  const properties = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : undefined;
  const inputSchema = properties && isRecord(properties.input) ? properties.input : undefined;
  if (!inputSchema) return { expectsObject: false, declaresSummary: false };
  const innerProperties = isRecord(inputSchema.properties) ? inputSchema.properties : undefined;
  return {
    expectsObject: inputSchema.type === "object" || innerProperties !== undefined,
    declaresSummary: innerProperties !== undefined && Object.hasOwn(innerProperties, "summary")
  };
}

/**
 * Parses a stringified JSON object when a model serialized a tool's nested `input` object as text,
 * or leaked sibling tool keys after its closing brace (`{"node":...}, "summary":"...", "act":"a1"}`
 * or without the trailing `}`).
 */
function parseInputString(value: unknown): { input: Record<string, unknown>; siblings?: Record<string, unknown> } | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{")) return undefined;
  if (trimmed.endsWith("}")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isRecord(parsed) ? { input: parsed } : undefined;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  for (const suffix of trimmed.endsWith("}") ? ["", "}"] : ["}"]) {
    try {
      const wrapped: unknown = JSON.parse(`{"input":${trimmed}${suffix}`);
      if (!isRecord(wrapped) || !isRecord(wrapped.input)) continue;
      const { input, ...siblings } = wrapped;
      return { input, siblings };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return undefined;
}

/** The wrapper `call` stands for (header), or why it stands for none. */
export function automationStudioLlmDecisionFromToolCall(offer: AutomationStudioLlmDecisionTools, call: AutomationStudioLlmDecisionToolCall): AutomationStudioLlmDecisionFromToolCallResult {
  const tool = offer.tools.find((candidate) => candidate.name === call.name);
  if (!tool) return { ok: false, reason: "unknown_tool" };
  if (!isRecord(call.input)) return { ok: false, reason: "input_not_object" };
  const decision: Record<string, unknown> = { kind: tool.variant.kind };
  if (tool.variant.toolId !== undefined) decision.toolId = tool.variant.toolId;
  const flattened = tool.flattenedInputKeys ? new Set(tool.flattenedInputKeys) : undefined;
  const flatInput: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(call.input)) {
    if (key === "summary" || key === "kind" || key === "toolId") continue;
    if (flattened?.has(key)) flatInput[key] = value;
    else decision[key] = value;
  }
  let summary = call.input.summary;
  const innerShape = toolInnerInputShape(tool);
  if (innerShape.expectsObject) {
    const parsed = parseInputString(decision.input);
    if (parsed !== undefined) {
      decision.input = parsed.input;
      if (parsed.siblings) {
        if (summary === undefined && typeof parsed.siblings.summary === "string") summary = parsed.siblings.summary;
        for (const [key, value] of Object.entries(parsed.siblings)) {
          if (key === "summary" || key === "kind" || key === "toolId") continue;
          if (flattened?.has(key)) {
            if (flatInput[key] === undefined) flatInput[key] = value;
          } else if (decision[key] === undefined) {
            decision[key] = value;
          }
        }
      }
    }
    if (Object.keys(flatInput).length > 0) {
      decision.input = isRecord(decision.input) ? { ...flatInput, ...decision.input } : flatInput;
    } else if (tool.flattenedInputKeys !== undefined && tool.flattenedInputHasRequired === false && decision.input === undefined && decision.callId !== undefined) {
      decision.input = {};
    }
    if (!innerShape.declaresSummary && isRecord(decision.input) && typeof decision.input.summary === "string") {
      if (summary === undefined) summary = decision.input.summary;
      const { summary: _lifted, ...rest } = decision.input;
      decision.input = rest;
    }
  }
  return { ok: true, response: { kind: offer.wrapperKind, ...(summary !== undefined ? { summary } : {}), decision } };
}
