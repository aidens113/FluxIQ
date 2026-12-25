// Adapter bridging the symbolic Connections Engine's `KnowledgeGapTeacherPort` to a
// structural `SymbolicLlmCompleter` port outside `runtime/connections/` (keeping
// `runtime/connections/` 100% LLM-free per `connections-zero-llm`).
//
// Sends ONLY the secret-free, ref-free `KnowledgeGapTeacherRequest`, enforces the
// remaining run purse (`budgetUsd`), validates JSON proposals strictly before passing
// them back to `resolveKnowledgeGap`, tracks exact `{ calls, tokens, usd }` usage
// (even on declined or invalid-JSON responses that spent tokens), and fails closed to
// `{ status: "declined", reason }` on missing configuration, exhausted budget, errors,
// or invalid replies.

import { z } from "@fluxiq/contracts/environment-nodes";
import { jsonValueSchema, type FluxNodeCost } from "@fluxiq/contracts/fluxnode";
import type {
  KnowledgeGapTeacherPort,
  KnowledgeGapTeacherProposal,
  KnowledgeGapTeacherRequest
} from "../../../../../runtime/connections/index.ts";
import { automationStudioWithoutRunSecrets } from "../../../../../runtime/run-secrets/index.ts";

const DEFAULT_TEACHER_MAX_TOKENS = 1024;
const USD_PRECISION_FACTOR = 1_000_000_000;
const FENCED_JSON_PATTERN = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/iu;
const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu,
  /\b(?:x-api-key|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/giu
];

const teacherProposalSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("proposed"),
      action: z.string().min(1),
      targetNodeId: z.string().min(1).optional(),
      params: z.record(z.string(), jsonValueSchema).optional(),
      rationale: z.string().min(1).optional()
    })
    .strict(),
  z
    .object({
      status: z.literal("declined"),
      reason: z.string().min(1)
    })
    .strict()
]);

const TEACHER_SYSTEM_PROMPT = [
  "You are a narrow fallback advisor for a deterministic symbolic automation engine.",
  "You receive a single KnowledgeGap with visible environment nodes (Core nodeIds and exposed attributes only, never private client refs or secrets), available declared actions, and contrastive runner-up explanations.",
  "Respond with ONLY one JSON object matching one of these two strict shapes:",
  '1) {"status":"proposed","action":"<declared action name>","targetNodeId":"<nodeId if targeting a node>","params":{},"rationale":"<brief reason>"}',
  '2) {"status":"declined","reason":"<why no safe single action can be proposed>"}',
  "Never invent actions or nodeIds that are not present in the request."
].join("\n");

/** Role identifier passed to `SymbolicLlmCompleter`. */
export type SymbolicLlmRole = "teacher" | "goal_compiler";

/** Structural completion request shared by symbolic hybrid adapters. */
export type SymbolicLlmCompletionRequest = {
  readonly role: SymbolicLlmRole;
  readonly system: string;
  readonly prompt: string;
  readonly maxTokens: number;
  readonly budgetRemainingUsd?: number;
};

/** Structural completion response returned by any router/model adapter. */
export type SymbolicLlmCompletionResponse = {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly provider: string;
  readonly model: string;
};

/** Structural LLM port keeping `fluxnode/symbolic/` decoupled from `programs/`. */
export type SymbolicLlmCompleter = {
  readonly complete: (
    request: SymbolicLlmCompletionRequest
  ) => Promise<SymbolicLlmCompletionResponse>;
};

/** Accumulated LLM usage for symbolic hybrid calls. */
export type SymbolicLlmUsageTotals = FluxNodeCost;

/** Telemetry event emitted after one `SymbolicLlmCompleter` call settles. */
export type SymbolicLlmCallRecord = {
  readonly role: SymbolicLlmRole;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly status: "succeeded" | "invalid_output" | "declined";
  readonly detail?: string;
};

/** Shared per-run purse and usage accumulator for hybrid symbolic LLM calls. */
export type SymbolicLlmCostLedger = {
  readonly budgetUsd?: number | undefined;
  readonly remainingUsd: () => number | undefined;
  readonly hasBudget: () => boolean;
  readonly record: (
    response: Pick<SymbolicLlmCompletionResponse, "inputTokens" | "outputTokens" | "costUsd">
  ) => void;
  readonly totals: () => SymbolicLlmUsageTotals;
};

/** Options accepted by `createSymbolicTeacherAdapter`. */
export type CreateSymbolicTeacherAdapterOptions = {
  readonly completer?: SymbolicLlmCompleter | undefined;
  readonly budgetUsd?: number | undefined;
  readonly ledger?: SymbolicLlmCostLedger | undefined;
  readonly maxTokens?: number | undefined;
  readonly onCall?: ((record: SymbolicLlmCallRecord) => void) | undefined;
};

/** Teacher adapter handle exposing the `KnowledgeGapTeacherPort` and exact cost totals. */
export type SymbolicTeacherAdapter = {
  readonly port: KnowledgeGapTeacherPort;
  readonly getUsage: () => SymbolicLlmUsageTotals;
};

function sanitizeNonNegativeInt(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function sanitizeUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * USD_PRECISION_FACTOR) / USD_PRECISION_FACTOR;
}

/** Creates a per-run cost ledger enforcing an optional USD ceiling across hybrid adapters. */
export function createSymbolicLlmCostLedger(budgetUsd?: number): SymbolicLlmCostLedger {
  const normalizedBudget =
    budgetUsd !== undefined && Number.isFinite(budgetUsd) ? Math.max(0, budgetUsd) : undefined;
  let calls = 0;
  let tokens = 0;
  let usd = 0;

  const remainingUsd = (): number | undefined => {
    if (normalizedBudget === undefined) return undefined;
    return sanitizeUsd(Math.max(0, normalizedBudget - usd));
  };

  return {
    ...(normalizedBudget !== undefined ? { budgetUsd: normalizedBudget } : {}),
    remainingUsd,
    hasBudget: () => {
      const remaining = remainingUsd();
      return remaining === undefined || remaining > 0;
    },
    record: (response) => {
      calls += 1;
      tokens +=
        sanitizeNonNegativeInt(response.inputTokens) +
        sanitizeNonNegativeInt(response.outputTokens);
      usd = sanitizeUsd(usd + sanitizeUsd(response.costUsd));
    },
    totals: () => ({ calls, tokens, usd })
  };
}

/** Masks run secrets and common credential patterns from error messages. */
export function maskSymbolicLlmSecrets(raw: string): string {
  let sanitized = automationStudioWithoutRunSecrets(raw);
  for (const pattern of SECRET_TOKEN_PATTERNS) {
    sanitized = sanitized.replace(pattern, "[withheld]");
  }
  return sanitized;
}

/** Parses a JSON value from a model reply, accepting plain JSON or one fenced JSON block. */
export function extractJsonObjectFromReply(
  text: string
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly reason: string } {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "Model returned an empty response." };
  }
  const fenced = FENCED_JSON_PATTERN.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `Response was not valid JSON: ${maskSymbolicLlmSecrets(detail)}` };
  }
}

function buildTeacherSafePrompt(request: KnowledgeGapTeacherRequest): string {
  const payload = {
    environmentId: request.environmentId,
    environmentTitle: request.environmentTitle,
    stepIndex: request.stepIndex,
    snapshotId: request.snapshotId,
    stateSignature: request.stateSignature,
    goal: request.goal,
    gap: request.gap,
    context: request.context,
    nodes: request.nodes,
    availableActions: request.availableActions,
    contrastiveRunnerUps: request.contrastiveRunnerUps
  };
  return JSON.stringify(automationStudioWithoutRunSecrets(payload), null, 2);
}

function checkProposalMatchesRequest(
  proposal: Extract<KnowledgeGapTeacherProposal, { readonly status: "proposed" }>,
  request: KnowledgeGapTeacherRequest
): string | undefined {
  const declared = request.availableActions.some((action) => action.name === proposal.action);
  if (!declared) {
    return `Teacher proposed undeclared action "${proposal.action}".`;
  }
  if (proposal.targetNodeId !== undefined) {
    const node = request.nodes.find((entry) => entry.nodeId === proposal.targetNodeId);
    if (node === undefined) {
      return `Teacher proposed unknown targetNodeId "${proposal.targetNodeId}".`;
    }
    if (!node.actions.includes(proposal.action)) {
      return `Target node "${proposal.targetNodeId}" does not offer action "${proposal.action}".`;
    }
  }
  return undefined;
}

/**
 * Builds a fail-closed `KnowledgeGapTeacherPort` over a structural `SymbolicLlmCompleter`.
 */
export function createSymbolicTeacherAdapter(
  options: CreateSymbolicTeacherAdapterOptions
): SymbolicTeacherAdapter {
  const ledger = options.ledger ?? createSymbolicLlmCostLedger(options.budgetUsd);
  const maxTokens = options.maxTokens ?? DEFAULT_TEACHER_MAX_TOKENS;

  const port: KnowledgeGapTeacherPort = {
    async proposeResolution(
      request: KnowledgeGapTeacherRequest
    ): Promise<KnowledgeGapTeacherProposal> {
      if (options.completer === undefined) {
        return {
          status: "declined",
          reason: "No LLM completer is configured for teacher escalation."
        };
      }
      if (!ledger.hasBudget()) {
        return {
          status: "declined",
          reason: "Run budget is exhausted; teacher escalation skipped."
        };
      }

      const remaining = ledger.remainingUsd();
      const prompt = buildTeacherSafePrompt(request);
      let response: SymbolicLlmCompletionResponse;
      try {
        response = await options.completer.complete({
          role: "teacher",
          system: TEACHER_SYSTEM_PROMPT,
          prompt,
          maxTokens,
          ...(remaining !== undefined ? { budgetRemainingUsd: remaining } : {})
        });
      } catch (error) {
        const message = maskSymbolicLlmSecrets(
          error instanceof Error ? error.message : String(error)
        );
        return {
          status: "declined",
          reason: `Teacher model call failed: ${message}`
        };
      }

      ledger.record(response);
      const parsedJson = extractJsonObjectFromReply(response.text);
      if (!parsedJson.ok) {
        options.onCall?.({
          role: "teacher",
          provider: response.provider,
          model: response.model,
          inputTokens: sanitizeNonNegativeInt(response.inputTokens),
          outputTokens: sanitizeNonNegativeInt(response.outputTokens),
          costUsd: sanitizeUsd(response.costUsd),
          status: "invalid_output",
          detail: parsedJson.reason
        });
        return { status: "declined", reason: parsedJson.reason };
      }

      const validated = teacherProposalSchema.safeParse(parsedJson.value);
      if (!validated.success) {
        const detail = validated.error.issues
          .map((issue) => `${issue.path.join(".") || "proposal"}: ${issue.message}`)
          .join("; ");
        const reason = `Teacher proposal failed schema validation: ${detail}`;
        options.onCall?.({
          role: "teacher",
          provider: response.provider,
          model: response.model,
          inputTokens: sanitizeNonNegativeInt(response.inputTokens),
          outputTokens: sanitizeNonNegativeInt(response.outputTokens),
          costUsd: sanitizeUsd(response.costUsd),
          status: "invalid_output",
          detail: reason
        });
        return { status: "declined", reason };
      }

      const proposal = validated.data as KnowledgeGapTeacherProposal;
      if (proposal.status === "declined") {
        options.onCall?.({
          role: "teacher",
          provider: response.provider,
          model: response.model,
          inputTokens: sanitizeNonNegativeInt(response.inputTokens),
          outputTokens: sanitizeNonNegativeInt(response.outputTokens),
          costUsd: sanitizeUsd(response.costUsd),
          status: "declined",
          detail: proposal.reason
        });
        return proposal;
      }

      const requestIssue = checkProposalMatchesRequest(proposal, request);
      if (requestIssue !== undefined) {
        options.onCall?.({
          role: "teacher",
          provider: response.provider,
          model: response.model,
          inputTokens: sanitizeNonNegativeInt(response.inputTokens),
          outputTokens: sanitizeNonNegativeInt(response.outputTokens),
          costUsd: sanitizeUsd(response.costUsd),
          status: "invalid_output",
          detail: requestIssue
        });
        return { status: "declined", reason: requestIssue };
      }

      options.onCall?.({
        role: "teacher",
        provider: response.provider,
        model: response.model,
        inputTokens: sanitizeNonNegativeInt(response.inputTokens),
        outputTokens: sanitizeNonNegativeInt(response.outputTokens),
        costUsd: sanitizeUsd(response.costUsd),
        status: "succeeded"
      });
      return proposal;
    }
  };

  return {
    port,
    getUsage: () => ledger.totals()
  };
}
