import type { KnowledgeFact } from "@fluxiq/contracts/connections";

function literal(value: string): { readonly kind: "literal"; readonly value: string } {
  return { kind: "literal", value };
}

function relationFact(
  id: string,
  predicate: string,
  subject: string,
  object: string,
  source: string,
  license: string
): KnowledgeFact {
  return {
    id,
    predicate,
    args: [literal(subject), literal(object)],
    layer: "l1_global",
    evidenceGrade: "promoted",
    source,
    license
  };
}

function fieldProjectionFact(
  fieldName: string,
  derivedPredicate: string,
  argIndex: number,
  mode: "truth" | "truth_or_phrase" | "number" | "string" | "boolean" | "literal"
): KnowledgeFact {
  return {
    id: `l1.fact.field_projection.${fieldName}.${derivedPredicate}`,
    predicate: "field_projection",
    args: [
      literal(fieldName),
      literal(derivedPredicate),
      { kind: "literal", value: argIndex },
      literal(mode)
    ],
    layer: "l1_global",
    evidenceGrade: "promoted",
    source: SCHEMA_SOURCE,
    license: SCHEMA_LICENSE
  };
}

function fieldAliasFact(canonical: string, alias: string): KnowledgeFact {
  return relationFact(
    `l1.fact.field_alias.${canonical}.${alias}`,
    "field_alias",
    canonical,
    alias,
    SCHEMA_SOURCE,
    SCHEMA_LICENSE
  );
}

const SCHEMA_SOURCE = "schema.org-curated";
const SCHEMA_LICENSE = "Apache-2.0";
const OEWN_SOURCE = "oewn-curated";
const OEWN_LICENSE = "CC-BY-4.0";

/**
 * Domain-neutral declarative `field_alias(canonical, alias)` facts enabling cross-source
 * column and metric normalization without platform-specific vocabulary.
 */
export const GLOBAL_FIELD_ALIAS_FACTS: readonly KnowledgeFact[] = [
  fieldAliasFact("score", "points"),
  fieldAliasFact("score", "votes"),
  fieldAliasFact("score", "upvotes"),
  fieldAliasFact("score", "karma"),
  fieldAliasFact("score", "upvoter"),
  fieldAliasFact("score", "voter"),
  fieldAliasFact("score", "voters"),
  fieldAliasFact("author", "owner"),
  fieldAliasFact("author", "creator"),
  fieldAliasFact("author", "by"),
  fieldAliasFact("author", "maintainer"),
  fieldAliasFact("comments", "replies"),
  fieldAliasFact("comments", "responses"),
  fieldAliasFact("comments", "discussions"),
  fieldAliasFact("title", "name"),
  fieldAliasFact("title", "label"),
  fieldAliasFact("title", "heading"),
  fieldAliasFact("title", "subject"),
  fieldAliasFact("title", "repo"),
  fieldAliasFact("title", "repository"),
  fieldAliasFact("title", "package"),
  fieldAliasFact("title", "project"),
  fieldAliasFact("title", "crate"),
  fieldAliasFact("title", "mission"),
  fieldAliasFact("title", "method"),
  fieldAliasFact("identifier", "id"),
  fieldAliasFact("identifier", "code"),
  fieldAliasFact("identifier", "key"),
  fieldAliasFact("published_at", "submitted_date"),
  fieldAliasFact("published_at", "release_date"),
  fieldAliasFact("published_at", "launch_date"),
  fieldAliasFact("published_at", "first_published"),
  fieldAliasFact("published_at", "created_at"),
  fieldAliasFact("published_at", "date"),
  fieldAliasFact("published_at", "updated_at"),
  fieldAliasFact("stars", "stargazers"),
  fieldAliasFact("stars", "favorites"),
  fieldAliasFact("downloads", "installs"),
  fieldAliasFact("duration", "length"),
  fieldAliasFact("duration", "runtime"),
  fieldAliasFact("duration", "elapsed"),
  fieldAliasFact("summary", "description"),
  fieldAliasFact("summary", "abstract"),
  fieldAliasFact("summary", "excerpt"),
  fieldAliasFact("summary", "overview"),
  fieldAliasFact("tags", "labels"),
  fieldAliasFact("tags", "topics"),
  fieldAliasFact("tags", "categories"),
  fieldAliasFact("tags", "keywords"),
  fieldAliasFact("level", "lvl"),
  fieldAliasFact("level", "tier"),
  fieldAliasFact("level", "rank"),
  fieldAliasFact("resource_ref", "reference"),
  fieldAliasFact("resource_ref", "target_ref")
];

/**
 * Declarative L1 `field_projection(fieldName, derivedPredicate, argIndex, mode)` facts
 * mapping generic record fields to derived predicates (overridable by L2/L2.5/L3 packs).
 */
export const GLOBAL_FIELD_PROJECTION_FACTS: readonly KnowledgeFact[] = [
  fieldProjectionFact("available", "item_available", 0, "truth_or_phrase"),
  fieldProjectionFact("price", "container_price", 1, "number"),
  fieldProjectionFact("rating", "container_rating", 1, "number"),
  fieldProjectionFact("item", "item_label", 1, "string"),
  fieldProjectionFact("title", "record_title", 1, "string"),
  fieldProjectionFact("title", "item_label", 1, "string"),
  fieldProjectionFact("metric", "record_metric", 1, "number"),
  fieldProjectionFact("date", "record_date", 1, "string"),
  fieldProjectionFact("published_at", "record_date", 1, "string"),
  fieldProjectionFact("duration", "record_duration", 1, "number"),
  fieldProjectionFact("relative_time", "record_relative_time", 1, "number")
];

/**
 * Curated domain-neutral Schema.org- and Open-English-WordNet-inspired taxonomy
 * and conceptual relations shipped in FluxIQ Global Model v0.
 */
export const GLOBAL_TAXONOMY_FACTS: readonly KnowledgeFact[] = [
  // Product & offering hierarchy (Schema.org inspired)
  relationFact("l1.fact.is_a.mug.drinkware", "is_a", "mug", "drinkware", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.cup.drinkware", "is_a", "cup", "drinkware", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.tumbler.drinkware", "is_a", "tumbler", "drinkware", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.bottle.drinkware", "is_a", "bottle", "drinkware", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.flask.drinkware", "is_a", "flask", "drinkware", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.drinkware.beverage_ware", "is_a", "drinkware", "beverage_ware", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.drinkware.product", "is_a", "drinkware", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.beverage_ware.product", "is_a", "beverage_ware", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.kitchenware.product", "is_a", "kitchenware", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.apparel.product", "is_a", "apparel", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.shirt.apparel", "is_a", "shirt", "apparel", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.jacket.apparel", "is_a", "jacket", "apparel", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.footwear.apparel", "is_a", "footwear", "apparel", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.electronics.product", "is_a", "electronics", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.accessory.product", "is_a", "accessory", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.book.product", "is_a", "book", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.supply.product", "is_a", "supply", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.product.offering", "is_a", "product", "offering", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.service.offering", "is_a", "service", "offering", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.offering.item", "is_a", "offering", "item", SCHEMA_SOURCE, SCHEMA_LICENSE),

  // Entities, records, issues, transactions, and collections
  relationFact("l1.fact.is_a.person.entity", "is_a", "person", "entity", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.organization.entity", "is_a", "organization", "entity", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.contact.record", "is_a", "contact", "record", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.directory_entry.record", "is_a", "directory_entry", "record", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.ticket.issue", "is_a", "ticket", "issue", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.incident.issue", "is_a", "incident", "issue", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.case.issue", "is_a", "case", "issue", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.alert.issue", "is_a", "alert", "issue", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.issue.record", "is_a", "issue", "record", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.record.item", "is_a", "record", "item", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.order.transaction", "is_a", "order", "transaction", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.purchase.transaction", "is_a", "purchase", "transaction", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.invoice.document", "is_a", "invoice", "document", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.receipt.document", "is_a", "receipt", "document", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.card.container", "is_a", "card", "container", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.row.container", "is_a", "row", "container", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.dialog.container", "is_a", "dialog", "container", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.catalog.collection", "is_a", "catalog", "collection", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.directory.collection", "is_a", "directory", "collection", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.queue.collection", "is_a", "queue", "collection", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.cart.collection", "is_a", "cart", "collection", SCHEMA_SOURCE, SCHEMA_LICENSE),

  // Domain-neutral controls and intent categories
  relationFact("l1.fact.is_a.trigger.control", "is_a", "trigger", "control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.action_control.control", "is_a", "action_control", "control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.text_input.input_control", "is_a", "text_input", "input_control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.choice_input.input_control", "is_a", "choice_input", "input_control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.toggle_input.input_control", "is_a", "toggle_input", "input_control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.input_control.control", "is_a", "input_control", "control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.submit_form.mutating_intent", "is_a", "submit_form", "mutating_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.add_to_cart.mutating_intent", "is_a", "add_to_cart", "mutating_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.remove_item.mutating_intent", "is_a", "remove_item", "mutating_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.triage_flag.mutating_intent", "is_a", "triage_flag", "mutating_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.confirm_order.lasting_intent", "is_a", "confirm_order", "lasting_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.open_item.navigation_intent", "is_a", "open_item", "navigation_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.next_batch.navigation_intent", "is_a", "next_batch", "navigation_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.previous_batch.navigation_intent", "is_a", "previous_batch", "navigation_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.search.query_intent", "is_a", "search", "query_intent", SCHEMA_SOURCE, SCHEMA_LICENSE),

  // Structural part_of and contains relations
  relationFact("l1.fact.part_of.price.offering", "part_of", "price", "offering", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.part_of.rating.offering", "part_of", "rating", "offering", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.part_of.availability.offering", "part_of", "availability", "offering", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.part_of.quantity.line_item", "part_of", "quantity", "line_item", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.part_of.line_item.order", "part_of", "line_item", "order", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.part_of.line_item.cart", "part_of", "line_item", "cart", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.part_of.input_control.form", "part_of", "input_control", "form", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.contains.catalog.product", "contains", "catalog", "product", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.contains.cart.line_item", "contains", "cart", "line_item", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.contains.directory.directory_entry", "contains", "directory", "directory_entry", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.contains.queue.issue", "contains", "queue", "issue", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.contains.collection.item", "contains", "collection", "item", SCHEMA_SOURCE, SCHEMA_LICENSE),

  // Semantic indicators and negations
  relationFact("l1.fact.indicates.in_stock.available", "indicates", "in_stock", "available", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.indicates.order_confirmed.goal_completed", "indicates", "order_confirmed", "goal_completed", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.indicates.validation_error.blocked_submission", "indicates", "validation_error", "blocked_submission", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.indicates.auth_gate.authentication_required", "indicates", "auth_gate", "authentication_required", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.indicates.triage_flag.review_required", "indicates", "triage_flag", "review_required", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.indicates.parsed_currency.price", "indicates", "parsed_currency", "price", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.indicates.parsed_rating.rating", "indicates", "parsed_rating", "rating", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.negates.out_of_stock.available", "negates", "out_of_stock", "available", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.negates.sold_out.available", "negates", "sold_out", "available", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.negates.unavailable.available", "negates", "unavailable", "available", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.negates.disabled.actionable", "negates", "disabled", "actionable", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.negates.validation_error.form_valid", "negates", "validation_error", "form_valid", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.negates.auth_gate.authenticated", "negates", "auth_gate", "authenticated", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.negates.rejected.approved", "negates", "rejected", "approved", OEWN_SOURCE, OEWN_LICENSE),

  // Domain-neutral associations
  relationFact("l1.fact.associated_with.basket.cart", "associated_with", "basket", "cart", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.associated_with.bag.cart", "associated_with", "bag", "cart", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.associated_with.tote.cart", "associated_with", "tote", "cart", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.associated_with.checkout.confirm_order", "associated_with", "checkout", "confirm_order", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.associated_with.sign_in.auth_gate", "associated_with", "sign_in", "auth_gate", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.associated_with.log_in.auth_gate", "associated_with", "log_in", "auth_gate", OEWN_SOURCE, OEWN_LICENSE),
  relationFact("l1.fact.associated_with.escalate.triage_flag", "associated_with", "escalate", "triage_flag", OEWN_SOURCE, OEWN_LICENSE),

  // Intent safety properties
  relationFact("l1.fact.has_property.confirm_order.lasting", "has_property", "confirm_order", "lasting", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.search.read_only", "has_property", "search", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.open_item.read_only", "has_property", "open_item", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.next_batch.read_only", "has_property", "next_batch", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.previous_batch.read_only", "has_property", "previous_batch", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.add_to_cart.reversible", "has_property", "add_to_cart", "reversible", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.remove_item.reversible", "has_property", "remove_item", "reversible", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.triage_flag.reversible", "has_property", "triage_flag", "reversible", SCHEMA_SOURCE, SCHEMA_LICENSE),

  // Domain-neutral structural navigation, sorting, search, and grid concepts
  relationFact("l1.fact.is_a.sort_control.control", "is_a", "sort_control", "control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.search_input.input_control", "is_a", "search_input", "input_control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.nav_section.control", "is_a", "nav_section", "control", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.detail_target.navigation_target", "is_a", "detail_target", "navigation_target", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.grid_container.container", "is_a", "grid_container", "container", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.record_row.row", "is_a", "record_row", "row", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.is_a.record_row.container", "is_a", "record_row", "container", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.sort_control.read_only", "has_property", "sort_control", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.nav_section.read_only", "has_property", "nav_section", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.has_property.detail_target.read_only", "has_property", "detail_target", "read_only", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.indicates.parsed_metric.metric", "indicates", "parsed_metric", "metric", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.indicates.parsed_date.published_at", "indicates", "parsed_date", "published_at", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.indicates.parsed_duration.duration", "indicates", "parsed_duration", "duration", SCHEMA_SOURCE, SCHEMA_LICENSE),
  relationFact("l1.fact.indicates.parsed_relative_time.relative_age", "indicates", "parsed_relative_time", "relative_age", SCHEMA_SOURCE, SCHEMA_LICENSE),

  ...GLOBAL_FIELD_ALIAS_FACTS,
  ...GLOBAL_FIELD_PROJECTION_FACTS
];
