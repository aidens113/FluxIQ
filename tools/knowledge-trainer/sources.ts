import {
  computeKnowledgePackDigest,
  conceptLexiconEntrySchema,
  knowledgeFactSchema,
  knowledgePackSchema
} from "../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack,
  KnowledgePackDigestInput,
  LexiconPartOfSpeech,
  Polarity
} from "../../packages/contracts/src/connections.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../packages/fluxiq/src/runtime/connections/index.ts";

/** Approved license identifiers emitted by curated external knowledge sources. */
export const CURATED_SCHEMA_ORG_LICENSE = "Apache-2.0" as const;
export const CURATED_OEWN_LICENSE = "CC-BY-4.0" as const;

const SCHEMA_ORG_EXT_SOURCE = "schema.org-curated-ext";
const OEWN_EXT_SOURCE = "oewn-curated-ext";

/** Options controlling layer and identifier prefix for curated source builders. */
export type CuratedSourceOptions = {
  readonly layer?: KnowledgeLayer;
  readonly idPrefix?: string;
};

/** Options for assembling a combined curated source KnowledgePack. */
export type CuratedSourcePackOptions = CuratedSourceOptions & {
  readonly id?: string;
  readonly version?: string;
  readonly name?: string;
  readonly description?: string;
  readonly dependsOn?: readonly string[];
  readonly createdAtMs?: number;
};

function literal(value: string): { readonly kind: "literal"; readonly value: string } {
  return { kind: "literal", value };
}

function relationFact(
  id: string,
  predicate: string,
  subject: string,
  object: string,
  layer: KnowledgeLayer
): KnowledgeFact {
  return knowledgeFactSchema.parse({
    id,
    predicate,
    args: [literal(subject), literal(object)],
    layer,
    evidenceGrade: "promoted",
    source: SCHEMA_ORG_EXT_SOURCE,
    license: CURATED_SCHEMA_ORG_LICENSE
  });
}

type LexiconSeed = {
  readonly suffix: string;
  readonly concept: string;
  readonly surfaceForms: readonly string[];
  readonly synonyms?: readonly string[];
  readonly polarity: Polarity;
  readonly partOfSpeech: LexiconPartOfSpeech;
  readonly matchWeight?: number;
  readonly negatesConcepts?: readonly string[];
};

function lexiconSeedToEntry(
  prefix: string,
  layer: KnowledgeLayer,
  seed: LexiconSeed
): ConceptLexiconEntry {
  return conceptLexiconEntrySchema.parse({
    id: `${prefix}.lex.${seed.suffix}`,
    concept: seed.concept,
    surfaceForms: [...seed.surfaceForms],
    ...(seed.synonyms !== undefined && seed.synonyms.length > 0
      ? { synonyms: [...seed.synonyms] }
      : {}),
    polarity: seed.polarity,
    partOfSpeech: seed.partOfSpeech,
    layer,
    evidenceGrade: "linguistic_hypothesis",
    matchWeight: seed.matchWeight ?? 1,
    ...(seed.negatesConcepts !== undefined && seed.negatesConcepts.length > 0
      ? { negatesConcepts: [...seed.negatesConcepts] }
      : {}),
    source: OEWN_EXT_SOURCE,
    license: CURATED_OEWN_LICENSE
  });
}

/**
 * Builds curated Apache-2.0 structured facts inspired by Schema.org vocabularies,
 * expanding on `FLUXIQ_GLOBAL_MODEL_V0` across commerce, form, account, and directory domains.
 * Uses zero ConceptNet or Wikidata dumps and zero environment-specific terminology.
 */
export function buildCuratedSchemaOrgFacts(
  options: CuratedSourceOptions = {}
): readonly KnowledgeFact[] {
  const layer = options.layer ?? "l1_global";
  const prefix = options.idPrefix ?? "l1.ext";

  const entries: readonly (readonly [string, string, string, string])[] = [
    // Product & commerce extensions
    ["is_a.bundle.product", "is_a", "bundle", "product"],
    ["is_a.consumable.product", "is_a", "consumable", "product"],
    ["is_a.equipment.product", "is_a", "equipment", "product"],
    ["is_a.subscription.service", "is_a", "subscription", "service"],
    ["is_a.warranty.offering", "is_a", "warranty", "offering"],
    ["is_a.shipping_option.offering", "is_a", "shipping_option", "offering"],
    ["is_a.discount_code.promotion", "is_a", "discount_code", "promotion"],
    ["is_a.voucher.promotion", "is_a", "voucher", "promotion"],
    ["is_a.payment_method.instrument", "is_a", "payment_method", "instrument"],
    ["is_a.billing_profile.record", "is_a", "billing_profile", "record"],
    ["is_a.refund.transaction", "is_a", "refund", "transaction"],
    ["is_a.shipment.fulfillment", "is_a", "shipment", "fulfillment"],
    ["part_of.shipping_option.order", "part_of", "shipping_option", "order"],
    ["part_of.discount_code.order", "part_of", "discount_code", "order"],
    ["part_of.payment_method.order", "part_of", "payment_method", "order"],
    ["part_of.tax_amount.order", "part_of", "tax_amount", "order"],
    ["part_of.subtotal.cart", "part_of", "subtotal", "cart"],
    ["has_property.refund.lasting", "has_property", "refund", "lasting"],
    ["has_property.apply_discount.reversible", "has_property", "apply_discount", "reversible"],
    ["has_property.select_shipping.reversible", "has_property", "select_shipping", "reversible"],

    // Form & intake extensions
    ["is_a.intake_form.form", "is_a", "intake_form", "form"],
    ["is_a.verification_form.form", "is_a", "verification_form", "form"],
    ["is_a.request_form.form", "is_a", "request_form", "form"],
    ["is_a.date_input.input_control", "is_a", "date_input", "input_control"],
    ["is_a.numeric_input.input_control", "is_a", "numeric_input", "input_control"],
    ["is_a.attachment_input.input_control", "is_a", "attachment_input", "input_control"],
    ["part_of.validation_message.form", "part_of", "validation_message", "form"],
    ["part_of.required_marker.input_control", "part_of", "required_marker", "input_control"],
    ["indicates.draft_saved.form_persisted", "indicates", "draft_saved", "form_persisted"],

    // Account & authentication extensions
    ["is_a.account_profile.record", "is_a", "account_profile", "record"],
    ["is_a.credential_recovery.auth_flow", "is_a", "credential_recovery", "auth_flow"],
    ["is_a.multi_factor_prompt.auth_gate", "is_a", "multi_factor_prompt", "auth_gate"],
    ["is_a.sign_out.mutating_intent", "is_a", "sign_out", "mutating_intent"],
    ["is_a.reset_credential.mutating_intent", "is_a", "reset_credential", "mutating_intent"],
    ["part_of.notification_preference.account_profile", "part_of", "notification_preference", "account_profile"],
    ["part_of.role_assignment.account_profile", "part_of", "role_assignment", "account_profile"],
    ["has_property.sign_out.reversible", "has_property", "sign_out", "reversible"],

    // Directory, listing & operational triage extensions
    ["is_a.audit_entry.record", "is_a", "audit_entry", "record"],
    ["is_a.dispatch_request.record", "is_a", "dispatch_request", "record"],
    ["is_a.ledger_entry.record", "is_a", "ledger_entry", "record"],
    ["is_a.directory_filter.control", "is_a", "directory_filter", "control"],
    ["is_a.sort_control.control", "is_a", "sort_control", "control"],
    ["is_a.batch_navigator.control", "is_a", "batch_navigator", "control"],
    ["is_a.export_records.query_intent", "is_a", "export_records", "query_intent"],
    ["is_a.sort_records.query_intent", "is_a", "sort_records", "query_intent"],
    ["is_a.clear_filter.query_intent", "is_a", "clear_filter", "query_intent"],
    ["contains.directory.audit_entry", "contains", "directory", "audit_entry"],
    ["contains.queue.dispatch_request", "contains", "queue", "dispatch_request"],
    ["has_property.export_records.read_only", "has_property", "export_records", "read_only"],
    ["has_property.sort_records.read_only", "has_property", "sort_records", "read_only"],
    ["has_property.clear_filter.read_only", "has_property", "clear_filter", "read_only"],
    ["indicates.sla_breach.review_required", "indicates", "sla_breach", "review_required"]
  ];

  return entries.map(([suffix, predicate, subject, object]) =>
    relationFact(`${prefix}.fact.${suffix}`, predicate, subject, object, layer)
  );
}

/**
 * Builds curated CC-BY-4.0 lexical entries inspired by Open English WordNet,
 * expanding on `FLUXIQ_GLOBAL_MODEL_V0` across commerce, form, account, and directory workflows.
 * Uses zero ConceptNet or Wikidata dumps and zero environment-specific terminology.
 */
export function buildCuratedWordNetLexicon(
  options: CuratedSourceOptions = {}
): readonly ConceptLexiconEntry[] {
  const layer = options.layer ?? "l1_global";
  const prefix = options.idPrefix ?? "l1.ext";

  const seeds: readonly LexiconSeed[] = [
    {
      suffix: "apply_discount",
      concept: "apply_discount",
      surfaceForms: ["apply coupon", "apply promo code", "redeem voucher", "apply discount"],
      synonyms: ["enter promo", "use voucher"],
      polarity: "positive",
      partOfSpeech: "phrase"
    },
    {
      suffix: "select_shipping",
      concept: "select_shipping",
      surfaceForms: ["select shipping", "choose delivery", "delivery method", "shipping option"],
      synonyms: ["express shipping", "standard delivery"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "update_quantity",
      concept: "update_quantity",
      surfaceForms: ["update quantity", "change quantity", "increase quantity", "decrease quantity"],
      synonyms: ["set count", "adjust units"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "backordered",
      concept: "backordered",
      surfaceForms: ["backordered", "on backorder", "restocking soon", "delayed stock"],
      synonyms: ["awaiting restock"],
      polarity: "negative",
      partOfSpeech: "adjective",
      negatesConcepts: ["available"]
    },
    {
      suffix: "draft_saved",
      concept: "draft_saved",
      surfaceForms: ["draft saved", "changes saved", "saved as draft", "progress saved"],
      synonyms: ["auto saved"],
      polarity: "positive",
      partOfSpeech: "phrase"
    },
    {
      suffix: "save_draft",
      concept: "save_draft",
      surfaceForms: ["save draft", "save for later", "keep draft"],
      synonyms: ["store draft"],
      polarity: "positive",
      partOfSpeech: "phrase"
    },
    {
      suffix: "manage_account",
      concept: "manage_account",
      surfaceForms: ["account settings", "manage account", "profile settings", "member profile"],
      synonyms: ["user preferences", "account overview"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "reset_credential",
      concept: "reset_credential",
      surfaceForms: ["reset passcode", "recover account", "forgot credential", "rotate key"],
      synonyms: ["credential recovery"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "sign_out",
      concept: "sign_out",
      surfaceForms: ["sign out", "log out", "end session", "disconnect account"],
      synonyms: ["leave session"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "clear_filter",
      concept: "clear_filter",
      surfaceForms: ["clear filters", "reset filters", "show all records", "remove filter"],
      synonyms: ["clear search"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "sort_records",
      concept: "sort_records",
      surfaceForms: ["sort by", "order by", "sort ascending", "sort descending"],
      synonyms: ["reorder list"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "export_records",
      concept: "export_records",
      surfaceForms: ["export records", "export table", "download report", "export csv"],
      synonyms: ["save report"],
      polarity: "neutral",
      partOfSpeech: "phrase"
    },
    {
      suffix: "acknowledge_alert",
      concept: "acknowledge_alert",
      surfaceForms: ["acknowledge alert", "mark acknowledged", "confirm receipt", "claim incident"],
      synonyms: ["accept alert", "take ownership"],
      polarity: "positive",
      partOfSpeech: "phrase"
    }
  ];

  return seeds.map((seed) => lexiconSeedToEntry(prefix, layer, seed));
}

/**
 * Assembles a license-clean, canonical SHA-256 stamped KnowledgePack combining
 * curated Schema.org (Apache-2.0) facts and Open English WordNet (CC-BY-4.0) lexicon entries.
 */
export function buildCuratedSourcePack(options: CuratedSourcePackOptions = {}): KnowledgePack {
  const layer = options.layer ?? "l1_global";
  const facts = buildCuratedSchemaOrgFacts({
    layer,
    ...(options.idPrefix !== undefined ? { idPrefix: options.idPrefix } : {})
  });
  const lexicon = buildCuratedWordNetLexicon({
    layer,
    ...(options.idPrefix !== undefined ? { idPrefix: options.idPrefix } : {})
  });

  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: options.id ?? "fluxiq.global-model.curated-ext",
    version: options.version ?? "0.1.0",
    name: options.name ?? "Curated Schema.org + OEWN Extension Pack",
    description:
      options.description ??
      "License-clean Apache-2.0 and CC-BY-4.0 structured facts and lexicon entries expanding FluxIQ Global Model v0.",
    layer,
    license: `${CURATED_SCHEMA_ORG_LICENSE} AND ${CURATED_OEWN_LICENSE}`,
    createdAtMs: options.createdAtMs ?? 0,
    dependsOn: options.dependsOn !== undefined ? [...options.dependsOn] : [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [...facts],
    lexicon: [...lexicon],
    rules: []
  };

  return knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });
}
