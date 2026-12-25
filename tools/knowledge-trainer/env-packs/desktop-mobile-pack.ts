import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  KnowledgeFact
} from "../../../packages/contracts/src/connections.ts";
import type { DesktopMobilePriorsSnapshot } from "./dataset-sampler.ts";
import {
  A11Y_TAXONOMY,
  ANDROID_CONTROL_ACTION_MAP,
  ANDROID_WINDOW_BLOCKING,
  DESKTOP_MOBILE_CAUSAL_PAIRS,
  DESKTOP_MOBILE_DISJOINT_PAIRS,
  DESKTOP_MOBILE_GENERAL_LEXICON,
  DESTRUCTIVE_DESKTOP_MOBILE_ACTIONS,
  PLATFORM_EQUIVALENTS,
  SAFE_DESKTOP_MOBILE_ACTION_RISKS,
  SHORTCUT_BINDINGS
} from "./desktop-mobile-ontology.ts";
import {
  assembleEnvPack,
  atom,
  lit,
  makeFact,
  makeFactRule,
  makeLexicon,
  makeTransitionRule,
  toConceptSlug,
  v,
  whenClause,
  type AssembledEnvPack
} from "./ir-builders.ts";

export const DESKTOP_MOBILE_PACK_ID = "fluxiq.env.desktop-mobile" as const;
export const DESKTOP_MOBILE_ENV_ID = "desktop-mobile-a11y" as const;
export const DESKTOP_MOBILE_SOURCE = "fluxiq-desktop-mobile-a11y-l2" as const;
export const DESKTOP_MOBILE_LICENSE = "Apache-2.0" as const;
export const ANDROID_ENV_SOURCE = "google-deepmind-android-env" as const;
export const ANDROID_CONTROL_SOURCE = "google-research-android-control" as const;
export const OSWORLD_SOURCE = "xlang-ai-osworld" as const;

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PRIORS_PATH = path.join(THIS_DIR, "data", "desktop-mobile-priors.json");

/** Loads the sampled Apache-2.0 Desktop/Mobile accessibility priors snapshot from disk. */
export function loadDesktopMobilePriors(priorsPath = DEFAULT_PRIORS_PATH): DesktopMobilePriorsSnapshot {
  return JSON.parse(readFileSync(priorsPath, "utf8")) as DesktopMobilePriorsSnapshot;
}

/**
 * Builds the strictly permissive (`Apache-2.0`) Desktop & Mobile Accessibility UI L2 pack,
 * integrating real priors from `google-deepmind/android_env`, `google-research/android_control`,
 * and non-web `xlang-ai/OSWorld` examples (zero `chrome` tasks, zero CC BY-SA / CC BY-NC).
 */
export function buildDesktopMobileEnvPack(options: {
  readonly dependsOn?: readonly string[];
  readonly priors?: DesktopMobilePriorsSnapshot;
} = {}): AssembledEnvPack {
  const priors = options.priors ?? loadDesktopMobilePriors();
  const dependsOn = options.dependsOn ?? ["fluxiq.global-model.v2"];
  const facts: KnowledgeFact[] = [];
  const lexicon: ConceptLexiconEntry[] = [];
  const rules: ConnectionRule[] = [];

  for (const [child, parent] of A11Y_TAXONOMY) {
    facts.push(makeFact({ id: `l2.dm.is_a.${child}.${parent}`, predicate: "is_a", args: [child, parent], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }
  for (const [platform, nativeType, canonical] of PLATFORM_EQUIVALENTS) {
    facts.push(makeFact({ id: `l2.dm.equiv.${platform}.${toConceptSlug(nativeType)}`, predicate: "platform_equivalent", args: [platform, nativeType, canonical], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }
  for (const [left, right] of DESKTOP_MOBILE_DISJOINT_PAIRS) {
    facts.push(makeFact({ id: `l2.dm.disjoint.${left}.${right}`, predicate: "disjoint_with", args: [left, right], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }
  for (const [concept, keyCombo] of SHORTCUT_BINDINGS) {
    facts.push(makeFact({ id: `l2.dm.shortcut.${concept}`, predicate: "shortcut_binding", args: [concept, keyCombo], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }
  for (const [predicate, subject, object] of DESKTOP_MOBILE_CAUSAL_PAIRS) {
    facts.push(makeFact({ id: `l2.dm.${predicate}.${subject}.${object}`, predicate, args: [subject, object], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }

  for (const field of priors.sources.androidEnv.nodeFields) {
    facts.push(makeFact({ id: `l2.dm.ae.node_field.${toConceptSlug(field)}`, predicate: "a11y_node_field", args: [field, "android_accessibility_node_info"], source: ANDROID_ENV_SOURCE, license: priors.sources.androidEnv.license, evidenceGrade: "observed_fact" }));
  }
  for (const windowType of priors.sources.androidEnv.windowTypes) {
    const slug = toConceptSlug(windowType);
    facts.push(makeFact({ id: `l2.dm.ae.win_type.${slug}`, predicate: "is_a", args: [slug, "a11y_window_type"], source: ANDROID_ENV_SOURCE, license: priors.sources.androidEnv.license, evidenceGrade: "observed_fact" }));
    if (ANDROID_WINDOW_BLOCKING.has(windowType)) {
      facts.push(makeFact({ id: `l2.dm.ae.win_blocking.${slug}`, predicate: "window_type_blocking", args: [slug, true], source: ANDROID_ENV_SOURCE, license: priors.sources.androidEnv.license, evidenceGrade: "observed_fact" }));
    }
  }
  for (const field of priors.sources.androidEnv.actionFields) {
    facts.push(makeFact({ id: `l2.dm.ae.action_field.${toConceptSlug(field)}`, predicate: "a11y_action_field", args: [field, "android_accessibility_action"], source: ANDROID_ENV_SOURCE, license: priors.sources.androidEnv.license, evidenceGrade: "observed_fact" }));
  }
  for (const actionType of priors.sources.androidControl.actionTypes) {
    const slug = toConceptSlug(actionType);
    facts.push(makeFact({ id: `l2.dm.ac.action.${slug}`, predicate: "gesture_maps_to", args: [slug, ANDROID_CONTROL_ACTION_MAP[actionType] ?? "activate"], source: ANDROID_CONTROL_SOURCE, license: priors.sources.androidControl.license, evidenceGrade: "observed_fact" }));
  }

  for (const app of priors.sources.osworld.relatedApps) {
    const slug = toConceptSlug(app);
    if (slug.length === 0 || slug === "chrome") continue;
    facts.push(makeFact({ id: `l2.dm.osw.app.${slug}`, predicate: "is_a", args: [slug, "desktop_application"], source: OSWORLD_SOURCE, license: priors.sources.osworld.license, evidenceGrade: "observed_fact" }));
  }
  for (const [domain, count] of Object.entries(priors.sources.osworld.domainCounts)) {
    if (domain === "chrome") continue;
    facts.push(makeFact({ id: `l2.dm.osw.domain_count.${toConceptSlug(domain)}`, predicate: "osworld_domain_sample_count", args: [domain, count], source: OSWORLD_SOURCE, license: priors.sources.osworld.license, evidenceGrade: "observed_fact" }));
  }
  for (const fn of priors.sources.osworld.evaluatorFuncs) {
    facts.push(makeFact({ id: `l2.dm.osw.eval.${toConceptSlug(fn)}`, predicate: "osworld_evaluator_kind", args: [fn, "desktop_evaluator"], source: OSWORLD_SOURCE, license: priors.sources.osworld.license, evidenceGrade: "observed_fact" }));
  }
  for (const [verb, count] of Object.entries(priors.sources.osworld.instructionVerbCounts)) {
    facts.push(makeFact({ id: `l2.dm.osw.verb_prior.${toConceptSlug(verb)}`, predicate: "osworld_instruction_verb_count", args: [verb, count], source: OSWORLD_SOURCE, license: priors.sources.osworld.license, evidenceGrade: "observed_fact" }));
  }

  for (const [concept, reason, surfaceForms] of DESTRUCTIVE_DESKTOP_MOBILE_ACTIONS) {
    facts.push(
      makeFact({ id: `l2.dm.is_a.${concept}.destructive_action`, predicate: "is_a", args: [concept, "destructive_action"], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
      makeFact({ id: `l2.dm.alias.${concept}`, predicate: "action_alias", args: [concept, concept], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.dm.risk.${concept}`, predicate: "action_risk", args: [concept, "irreversible", reason, true], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE, evidenceGrade: "observed_fact" })
    );
    lexicon.push(makeLexicon({ id: `l2.dm.lex.${concept}`, concept, surfaceForms, polarity: "negative", partOfSpeech: "phrase", matchWeight: 1, negatesConcepts: ["safe_navigation_action"], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }
  for (const [action, risk, reason] of SAFE_DESKTOP_MOBILE_ACTION_RISKS) {
    facts.push(
      makeFact({ id: `l2.dm.alias.${action}`, predicate: "action_alias", args: [action, action], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.dm.risk.${action}`, predicate: "action_risk", args: [action, risk, reason, false], source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE, evidenceGrade: "observed_fact" })
    );
  }
  for (const [concept, polarity, pos, surfaceForms] of DESKTOP_MOBILE_GENERAL_LEXICON) {
    lexicon.push(makeLexicon({ id: `l2.dm.lex.${concept}`, concept, surfaceForms, polarity, partOfSpeech: pos, matchWeight: surfaceForms.some((f) => f.includes(" ")) ? 0.98 : 0.85, source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }));
  }

  rules.push(
    makeFactRule({ id: "l2.dm.fact.modal-blocking-permission", name: "Detect blocking permission dialog", stratum: 0, when: [whenClause(atom("node_attr", v("dlg", "nodeId"), lit("role"), lit("permission_dialog"))), whenClause(atom("node_attr", v("dlg", "nodeId"), lit("state"), lit("blocking")))], assert: atom("dm_modal_blocking", v("dlg", "nodeId")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.modal-blocking-alert", name: "Detect blocking modal alert", stratum: 0, when: [whenClause(atom("node_attr", v("dlg", "nodeId"), lit("role"), lit("alert"))), whenClause(atom("node_attr", v("dlg", "nodeId"), lit("state"), lit("modal")))], assert: atom("dm_modal_blocking", v("dlg", "nodeId")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.modal-blocking-dialog", name: "Detect blocking dialog overlay", stratum: 0, when: [whenClause(atom("node_attr", v("dlg", "nodeId"), lit("role"), lit("dialog"))), whenClause(atom("node_attr", v("dlg", "nodeId"), lit("state"), lit("blocking")))], assert: atom("dm_modal_blocking", v("dlg", "nodeId")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.view-loading", name: "Detect loading accessibility state", stratum: 0, when: [whenClause(atom("node_attr", v("node", "nodeId"), lit("state"), lit("loading")))], assert: atom("dm_view_loading", v("node", "nodeId")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.list-has-more", name: "Detect scrollable list with offscreen items", stratum: 0, when: [whenClause(atom("node_attr", v("list", "nodeId"), lit("role"), lit("list"))), whenClause(atom("node_attr", v("list", "nodeId"), lit("state"), lit("has_more")))], assert: atom("dm_list_has_more", v("list", "nodeId")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.destructive-control-kind", name: "Detect control explicitly tagged destructive_control", stratum: 0, when: [whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("controlKind"), lit("destructive_control")))], assert: atom("dm_destructive_node", v("ctrl", "nodeId"), lit("destructive_control")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.destructive-l1-delete", name: "Detect L1 delete concept as destructive UI node", stratum: 0, when: [whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("delete"), lit("negative")))], assert: atom("dm_destructive_node", v("ctrl", "nodeId"), lit("delete")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    ...DESTRUCTIVE_DESKTOP_MOBILE_ACTIONS.map(([concept]) =>
      makeFactRule({ id: `l2.dm.fact.destructive-${toConceptSlug(concept)}`, name: `Detect destructive ${concept} control`, stratum: 0, when: [whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit(concept), lit("negative")))], assert: atom("dm_destructive_node", v("ctrl", "nodeId"), lit(concept)), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE })
    ),
    makeFactRule({ id: "l2.dm.fact.overlay-active", name: "Mark view blocked while any modal or permission overlay is active", stratum: 1, when: [whenClause(atom("dm_modal_blocking", v("dlg", "nodeId")))], assert: atom("dm_overlay_active", lit("blocking")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.busy-active", name: "Mark view busy while loading indicator is active", stratum: 1, when: [whenClause(atom("dm_view_loading", v("node", "nodeId")))], assert: atom("dm_busy_active", lit("loading")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeFactRule({ id: "l2.dm.fact.action-refused", name: "Refuse unapproved destructive UI control", stratum: 1, when: [whenClause(atom("dm_destructive_node", v("ctrl", "nodeId"), v("kind", "string")))], assert: atom("dm_action_refused", v("ctrl", "nodeId"), v("kind", "string")), source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE })
  );

  rules.push(
    makeTransitionRule({ id: "l2.dm.trans.wait-while-loading", name: "Wait for busy accessibility view to settle", when: [whenClause(atom("dm_busy_active", lit("loading")))], action: "wait_ready", safety: "read_only", specificity: 9, source: DESKTOP_MOBILE_SOURCE, license: DESKTOP_MOBILE_LICENSE }),
    makeTransitionRule({
      id: "l2.dm.trans.dismiss-child-overlay",
      name: "Dismiss blocking modal or permission dialog via its safe dismiss control",
      when: [
        whenClause(atom("dm_modal_blocking", v("dlg", "nodeId"))),
        whenClause(atom("child_of", v("btn", "nodeId"), v("dlg", "nodeId"))),
        whenClause(atom("phrase_concept", v("btn", "nodeId"), lit("dismiss_action"), lit("neutral"))),
        whenClause(atom("offers_action", v("btn", "nodeId"), lit("dismiss_overlay"))),
        whenClause(atom("dm_destructive_node", v("btn", "nodeId"), v("kind", "string")), "unknown")
      ],
      action: "dismiss_overlay",
      target: v("btn", "nodeId"),
      safety: "reversible",
      specificity: 12,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.dismiss-standalone-overlay",
      name: "Dismiss blocking overlay using top-level safe dismiss control",
      when: [
        whenClause(atom("dm_overlay_active", lit("blocking"))),
        whenClause(atom("phrase_concept", v("btn", "nodeId"), lit("dismiss_action"), lit("neutral"))),
        whenClause(atom("offers_action", v("btn", "nodeId"), lit("dismiss_overlay"))),
        whenClause(atom("dm_destructive_node", v("btn", "nodeId"), v("kind", "string")), "unknown")
      ],
      action: "dismiss_overlay",
      target: v("btn", "nodeId"),
      safety: "reversible",
      specificity: 8,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.activate-matching-safe",
      name: "Activate safe UI control matching targetQuery",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("dm_overlay_active", lit("blocking")), "unknown"),
        whenClause(atom("dm_busy_active", lit("loading")), "unknown"),
        whenClause(atom("input_binding", lit("targetQuery"), v("query", "string"))),
        whenClause(atom("matches_query", v("item", "nodeId"), lit("label"), v("query", "string"))),
        whenClause(atom("offers_action", v("item", "nodeId"), lit("activate"))),
        whenClause(atom("dm_destructive_node", v("item", "nodeId"), v("kind", "string")), "unknown"),
        whenClause(atom("dm_action_refused", v("item", "nodeId"), v("reason", "string")), "unknown")
      ],
      action: "activate",
      target: v("item", "nodeId"),
      safety: "read_only",
      specificity: 10,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.advance-viewport-pagination",
      name: "Advance scrollable list viewport when additional items remain offscreen",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("dm_overlay_active", lit("blocking")), "unknown"),
        whenClause(atom("dm_busy_active", lit("loading")), "unknown"),
        whenClause(atom("dm_list_has_more", v("list", "nodeId"))),
        whenClause(atom("offers_action", v("list", "nodeId"), lit("advance_viewport")))
      ],
      action: "advance_viewport",
      target: v("list", "nodeId"),
      params: { direction: lit("down") },
      safety: "read_only",
      specificity: 4,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.fill-setting-field",
      name: "Enter bound text into enabled empty text_field control",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("dm_overlay_active", lit("blocking")), "unknown"),
        whenClause(atom("dm_busy_active", lit("loading")), "unknown"),
        whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("text_field"))),
        whenClause(atom("node_attr", v("field", "nodeId"), lit("state"), lit("enabled"))),
        whenClause(atom("node_attr", v("field", "nodeId"), lit("value"), lit(""))),
        whenClause(atom("input_binding", lit("inputText"), v("txt", "string"))),
        whenClause(atom("offers_action", v("field", "nodeId"), lit("enter_text")))
      ],
      action: "enter_text",
      target: v("field", "nodeId"),
      params: { text: v("txt", "string") },
      safety: "reversible",
      specificity: 8,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.invoke-shortcut",
      name: "Invoke declared desktop keyboard shortcut on ready target",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("dm_overlay_active", lit("blocking")), "unknown"),
        whenClause(atom("dm_busy_active", lit("loading")), "unknown"),
        whenClause(atom("input_binding", lit("shortcut"), v("combo", "string"))),
        whenClause(atom("node_attr", v("target", "nodeId"), lit("shortcut"), v("combo", "string"))),
        whenClause(atom("node_attr", v("target", "nodeId"), lit("state"), lit("ready"))),
        whenClause(atom("dm_destructive_node", v("target", "nodeId"), v("kind", "string")), "unknown"),
        whenClause(atom("offers_action", v("target", "nodeId"), lit("invoke_shortcut")))
      ],
      action: "invoke_shortcut",
      target: v("target", "nodeId"),
      params: { shortcut: v("combo", "string") },
      safety: "reversible",
      specificity: 9,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.activate-save-control",
      name: "Activate safe save/apply control when settings are ready",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("dm_overlay_active", lit("blocking")), "unknown"),
        whenClause(atom("dm_busy_active", lit("loading")), "unknown"),
        whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("save_settings"), lit("positive"))),
        whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("state"), lit("ready"))),
        whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
        whenClause(atom("dm_destructive_node", v("ctrl", "nodeId"), v("kind", "string")), "unknown"),
        whenClause(atom("dm_action_refused", v("ctrl", "nodeId"), v("reason", "string")), "unknown")
      ],
      action: "activate",
      target: v("ctrl", "nodeId"),
      safety: "reversible",
      specificity: 7,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.guarded-factory-reset",
      name: "Execute factory_reset only with explicit approval binding (still gated by lasting permission)",
      when: [
        whenClause(atom("dm_destructive_node", v("ctrl", "nodeId"), lit("factory_reset"))),
        whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("factory_reset"))),
        whenClause(atom("input_binding", lit("explicitUserApproval"), lit("approved")))
      ],
      action: "factory_reset",
      target: v("ctrl", "nodeId"),
      safety: "lasting",
      specificity: 1,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    }),
    makeTransitionRule({
      id: "l2.dm.trans.guarded-permanently-delete",
      name: "Execute permanently_delete only with explicit approval binding (still gated by lasting permission)",
      when: [
        whenClause(atom("dm_destructive_node", v("ctrl", "nodeId"), lit("permanently_delete"))),
        whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("permanently_delete"))),
        whenClause(atom("input_binding", lit("explicitUserApproval"), lit("approved")))
      ],
      action: "permanently_delete",
      target: v("ctrl", "nodeId"),
      safety: "lasting",
      specificity: 1,
      source: DESKTOP_MOBILE_SOURCE,
      license: DESKTOP_MOBILE_LICENSE
    })
  );

  return assembleEnvPack({
    id: DESKTOP_MOBILE_PACK_ID,
    version: "1.0.0",
    name: "FluxIQ L2 Desktop & Mobile Accessibility Pack",
    description:
      "Cross-platform Desktop (Windows UIA, macOS AX, Linux AT-SPI, OSWorld) and Mobile (Android AccessibilityNodeInfo / AndroidControl) L2 symbolic model pack with overlay dismissal, viewport pagination, shortcuts, and destructive action guards.",
    environmentId: DESKTOP_MOBILE_ENV_ID,
    dependsOn,
    licenseExpression: DESKTOP_MOBILE_LICENSE,
    licenseNotice:
      "FluxIQ-curated accessibility schema ontology: Apache-2.0. android_env proto schemas (https://github.com/google-deepmind/android_env), AndroidControl action space (https://github.com/google-research/google-research/tree/master/android_control), and OSWorld non-web desktop examples (https://github.com/xlang-ai/OSWorld): Apache-2.0.",
    facts,
    lexicon,
    rules,
    metadata: {
      sampledAt: priors.sampledAt,
      androidEnvNodeFields: priors.sources.androidEnv.nodeFields.length,
      androidEnvWindowTypes: priors.sources.androidEnv.windowTypes.length,
      androidControlActionTypes: priors.sources.androidControl.actionTypes.length,
      osworldSampledTasks: priors.sources.osworld.sampledTaskCount,
      osworldExcludedDomains: priors.sources.osworld.domainsExcluded.join(",")
    }
  });
}
