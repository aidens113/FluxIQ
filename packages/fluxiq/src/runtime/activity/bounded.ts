import {
  type ClientGatewayActivityAgent,
  type ClientGatewayActivityStatus,
  CLIENT_GATEWAY_ACTIVITY_RECOVERY_EVENTS,
  CLIENT_GATEWAY_ACTIVITY_RECOVERY_KINDS,
  CLIENT_GATEWAY_ACTIVITY_RECOVERY_OUTCOMES,
  CLIENT_GATEWAY_ACTIVITY_RESOLUTIONS,
  CLIENT_GATEWAY_ACTIVITY_SKIP_REASONS,
  CLIENT_GATEWAY_ACTIVITY_STATUS_KINDS,
  CLIENT_GATEWAY_ACTIVITY_THINKING_ROLES
} from "@fluxiq/contracts/client-gateway";
import { cutAtWord } from "../../ui/index.ts";
import type { AutomationStudioActivityInput } from "./contracts.ts";
import { AUTOMATION_STUDIO_ACTIVITY_LIMITS } from "./limits.ts";
import { boundedAutomationStudioProjectCard } from "./project-card-bounds.ts";

type Detail = NonNullable<AutomationStudioActivityInput["detail"]>;

const RESOLUTIONS: ReadonlySet<string> = new Set(CLIENT_GATEWAY_ACTIVITY_RESOLUTIONS);
const RECOVERY_KINDS: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTIVITY_RECOVERY_KINDS);
const RECOVERY_OUTCOMES: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTIVITY_RECOVERY_OUTCOMES);
const RECOVERY_EVENTS: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTIVITY_RECOVERY_EVENTS);
const SKIP_REASONS: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTIVITY_SKIP_REASONS);
const STATUS_KINDS: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTIVITY_STATUS_KINDS);
const THINKING_ROLES: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTIVITY_THINKING_ROLES);
/** An id a recovery may lead to: no whitespace, at most 200 characters. */
const TARGET_ID = /^[^\s]{1,200}$/u;
/** A run of hex as long as a digest's: never a brief id the chat is shown (the extension hides rows that show one). */
const DIGEST_LIKE = /[a-f0-9]{32,}/iu;
/** The roles `ClientGatewayActivityAgent` names; a record, so a role added there fails to compile here until it is bounded. */
const AGENT_ROLES: Readonly<Record<ClientGatewayActivityAgent["role"], true>> = { supervisor: true, builder: true, repair: true, validator: true };

/** `value` within `max` characters, cut at a word: a row that ended "...so che..." read as broken (t774). */
function clip(value: string, max: number): string {
  return cutAtWord(value, max);
}

type Recovery = NonNullable<Detail["recovery"]>;

/**
 * A `step` row's recovery with its subject cut to the title's bound, or
 * `undefined` when a closed field is outside the contract or the subject is
 * empty. `event` is kept only on a `handler` recovery, and `targetId` only
 * when it is id-shaped.
 */
function boundedRecovery(recovery: Recovery): Recovery | undefined {
  const subject = typeof recovery.subject === "string" ? recovery.subject.trim() : "";
  if (!RECOVERY_KINDS.has(recovery.kind) || !RECOVERY_OUTCOMES.has(recovery.outcome) || !subject) return undefined;
  const event = recovery.kind === "handler" && RECOVERY_EVENTS.has(recovery.event) ? recovery.event : undefined;
  const targetId = typeof recovery.targetId === "string" && TARGET_ID.test(recovery.targetId) ? recovery.targetId : undefined;
  return {
    kind: recovery.kind,
    subject: clip(subject, AUTOMATION_STUDIO_ACTIVITY_LIMITS.title),
    outcome: recovery.outcome,
    ...(event === undefined ? {} : { event }),
    ...(targetId === undefined ? {} : { targetId })
  };
}

type Skipped = NonNullable<Detail["skipped"]>;

/**
 * A `step` row's skip with its subject trimmed and cut to the title's bound,
 * or `undefined` when its reason is outside the contract. An empty subject is
 * left out rather than sent.
 */
function boundedSkip(skipped: Skipped): Skipped | undefined {
  if (!SKIP_REASONS.has(skipped.reason)) return undefined;
  const subject = typeof skipped.subject === "string" ? skipped.subject.trim() : "";
  return { reason: skipped.reason, ...(subject ? { subject: clip(subject, AUTOMATION_STUDIO_ACTIVITY_LIMITS.title) } : {}) };
}

/**
 * The detail row with its strings cut to their bounds, and a `resolution`
 * kept only when the contract names it and the row is an `ask`: it says how a
 * wait on the person ended, and no other row carries one. Likewise a
 * `recovery` or a `skipped` is kept only on a `step` row, and only in the
 * contract's shape, and a `project` card only on a `note` row, rebuilt in its
 * closed shape (`./project-card-bounds.ts`).
 */
function boundedDetail(detail: Detail): Detail {
  const limits = AUTOMATION_STUDIO_ACTIVITY_LIMITS;
  const { resolution, recovery, skipped, project, ...rest } = detail;
  const kept = resolution !== undefined && detail.kind === "ask" && RESOLUTIONS.has(resolution);
  const recovered = recovery !== undefined && detail.kind === "step" ? boundedRecovery(recovery) : undefined;
  const skip = skipped !== undefined && detail.kind === "step" ? boundedSkip(skipped) : undefined;
  const card = project !== undefined && detail.kind === "note" ? boundedAutomationStudioProjectCard(project) : undefined;
  return {
    ...rest,
    title: clip(detail.title, limits.title),
    ...(detail.text === undefined ? {} : { text: clip(detail.text, limits.text) }),
    ...(kept ? { resolution } : {}),
    ...(recovered ? { recovery: recovered } : {}),
    ...(skip ? { skipped: skip } : {}),
    ...(card ? { project: card } : {})
  };
}

/**
 * The agent an event names, in the contract's closed shape, or `undefined`
 * when its role is not one the contract names. A `briefId` that is not
 * id-shaped or looks like a digest is left out, and `subflowName` is trimmed
 * and cut to the title's bound (left out when empty). Unknown fields are never
 * copied.
 */
function boundedAgent(agent: unknown): ClientGatewayActivityAgent | undefined {
  if (typeof agent !== "object" || agent === null || Array.isArray(agent)) return undefined;
  const { role, briefId, subflowName } = agent as Record<string, unknown>;
  if (typeof role !== "string" || !Object.hasOwn(AGENT_ROLES, role)) return undefined;
  const brief = typeof briefId === "string" && TARGET_ID.test(briefId) && !DIGEST_LIKE.test(briefId) ? briefId : undefined;
  const name = typeof subflowName === "string" ? subflowName.trim() : "";
  return {
    role: role as ClientGatewayActivityAgent["role"],
    ...(brief === undefined ? {} : { briefId: brief }),
    ...(name ? { subflowName: clip(name, AUTOMATION_STUDIO_ACTIVITY_LIMITS.title) } : {})
  };
}

type Step = NonNullable<AutomationStudioActivityInput["step"]>;

/** The step with its authored label and its row (`./step/started.ts`) cut to the title's bound. */
function boundedStep(step: Step): Step {
  const limits = AUTOMATION_STUDIO_ACTIVITY_LIMITS;
  return {
    ...step,
    ...(step.label === undefined ? {} : { label: clip(step.label, limits.title) }),
    ...(step.row === undefined ? {} : { row: clip(step.row, limits.title) })
  };
}

/**
 * The live status in the contract's closed shape (t1099), or `undefined` when
 * its kind is not one the contract names, so the event goes without it. `role`
 * is kept only on `thinking` and only when the contract names it; `text` is
 * trimmed, left out when empty and cut at a word to its bound; `seconds` is
 * kept as whole seconds within its bound, else left out. Unknown fields are
 * never copied.
 */
function boundedStatus(status: unknown): ClientGatewayActivityStatus | undefined {
  if (typeof status !== "object" || status === null || Array.isArray(status)) return undefined;
  const { kind, role, text, seconds } = status as Record<string, unknown>;
  if (!STATUS_KINDS.has(kind)) return undefined;
  const limits = AUTOMATION_STUDIO_ACTIVITY_LIMITS;
  const said = typeof text === "string" ? text.trim() : "";
  const whole = typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds) + 0 : undefined;
  return {
    kind: kind as ClientGatewayActivityStatus["kind"],
    ...(kind === "thinking" && THINKING_ROLES.has(role) ? { role: role as NonNullable<ClientGatewayActivityStatus["role"]> } : {}),
    ...(said ? { text: clip(said, limits.statusText) } : {}),
    ...(whole !== undefined && whole >= 0 && whole <= limits.statusSeconds ? { seconds: whole } : {})
  };
}

/**
 * The event with every string cut to its bound. Only the strings the contract
 * bounds are touched (the step's authored label, and the row a list loop's
 * pass is on, are held to the title's bound); ids pass through as the emission
 * site wrote them. The agent it names is kept only in the contract's closed
 * shape (`boundedAgent`), and is left off the event when its role is unknown;
 * likewise its live status (`boundedStatus`), left off when its kind is unknown.
 */
export function boundedAutomationStudioActivity(input: AutomationStudioActivityInput): AutomationStudioActivityInput {
  const limits = AUTOMATION_STUDIO_ACTIVITY_LIMITS;
  const { agent, status, ...rest } = input;
  const named = agent === undefined ? undefined : boundedAgent(agent);
  const waiting = status === undefined ? undefined : boundedStatus(status);
  return {
    ...rest,
    label: clip(input.label, limits.label),
    ...(input.step ? { step: boundedStep(input.step) } : {}),
    ...(input.detail ? { detail: boundedDetail(input.detail) } : {}),
    ...(named ? { agent: named } : {}),
    ...(waiting ? { status: waiting } : {})
  };
}
