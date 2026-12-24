import type { Polarity } from "../../../packages/contracts/src/connections.ts";

/** Core Schema.org Action roots whose full domain-neutral subclass hierarchy is extracted. */
export const SCHEMA_ORG_ACTION_ROOTS: readonly string[] = [
  "Action",
  "TradeAction",
  "BuyAction",
  "OrderAction",
  "SearchAction",
  "FindAction",
  "CreateAction",
  "UpdateAction",
  "DeleteAction",
  "TransferAction",
  "InteractAction",
  "CommunicateAction",
  "ControlAction",
  "AssessAction",
  "CheckAction",
  "ConfirmAction"
] as const;

/** Core Schema.org entity, commerce, value, document, and enumeration roots. */
export const SCHEMA_ORG_ENTITY_ROOTS: readonly string[] = [
  "Product",
  "Offer",
  "Order",
  "Invoice",
  "Intangible",
  "StructuredValue",
  "PriceSpecification",
  "MonetaryAmount",
  "QuantitativeValue",
  "Rating",
  "Enumeration",
  "ItemAvailability",
  "ActionStatusType",
  "OrderStatus",
  "DigitalDocument",
  "Message",
  "Person",
  "Organization",
  "ItemList",
  "ContactPoint",
  "PostalAddress"
] as const;

/** Roots whose direct Schema.org subclasses (depth 1) are also included. */
export const DIRECT_SUBCLASS_EXPANSION_ROOTS: ReadonlySet<string> = new Set([
  "Product",
  "Offer",
  "Order",
  "Invoice",
  "StructuredValue",
  "PriceSpecification",
  "MonetaryAmount",
  "QuantitativeValue",
  "Rating",
  "DigitalDocument",
  "Message",
  "ItemList",
  "ContactPoint",
  "PostalAddress"
]);

/** High-signal Schema.org supporting classes included to connect hierarchy cleanly. */
export const SCHEMA_ORG_EXPLICIT_CLASSES: ReadonlySet<string> = new Set([
  "Thing",
  "CreativeWork",
  "StatusEnumeration",
  "PaymentStatusType",
  "DeliveryMethod",
  "OfferItemCondition",
  "OrderItem",
  "ParcelDelivery",
  "Demand",
  "Service",
  "Reservation",
  "Ticket",
  "Brand",
  "PropertyValue",
  "DefinedTerm",
  "MerchantReturnPolicy",
  "OfferCatalog",
  "AggregateOffer",
  "AggregateRating",
  "EmailMessage"
]);

/** High-signal Schema.org Action classes exported directly into the Global Model lexicon. */
export const CURATED_ACTION_LEXICON_CLASSES: ReadonlySet<string> = new Set([
  "AcceptAction",
  "ActivateAction",
  "AddAction",
  "AgreeAction",
  "AllocateAction",
  "ApplyAction",
  "AskAction",
  "AssessAction",
  "AssignAction",
  "AuthenticateAction",
  "AuthorizeAction",
  "BuyAction",
  "CancelAction",
  "CheckAction",
  "CheckInAction",
  "CheckOutAction",
  "ChooseAction",
  "CommunicateAction",
  "ConfirmAction",
  "ControlAction",
  "CreateAction",
  "DeactivateAction",
  "DeleteAction",
  "DisagreeAction",
  "DiscoverAction",
  "DownloadAction",
  "EndorseAction",
  "FindAction",
  "GiveAction",
  "IgnoreAction",
  "InformAction",
  "InsertAction",
  "InstallAction",
  "InteractAction",
  "OrderAction",
  "PayAction",
  "ReceiveAction",
  "RegisterAction",
  "RejectAction",
  "RemoveAction",
  "ReplaceAction",
  "ReplyAction",
  "ReserveAction",
  "ResumeAction",
  "ReturnAction",
  "ReviewAction",
  "ScheduleAction",
  "SearchAction",
  "SellAction",
  "SendAction",
  "ShareAction",
  "SubscribeAction",
  "SuspendAction",
  "TakeAction",
  "TrackAction",
  "TradeAction",
  "TransferAction",
  "UnRegisterAction",
  "UpdateAction",
  "UseAction"
]);

/** High-signal Schema.org `rdf:Property` names extracted into `has_property` facts. */
export const TARGET_SCHEMA_PROPERTIES: ReadonlySet<string> = new Set([
  "acceptedPaymentMethod",
  "actionStatus",
  "addressCountry",
  "addressLocality",
  "addressRegion",
  "agent",
  "availability",
  "bestRating",
  "billingAddress",
  "brand",
  "category",
  "confirmationNumber",
  "contactType",
  "currency",
  "customer",
  "dateCreated",
  "dateModified",
  "deliveryMethod",
  "description",
  "discount",
  "discountCode",
  "eligibleQuantity",
  "email",
  "endTime",
  "error",
  "gtin",
  "identifier",
  "instrument",
  "itemCondition",
  "itemListElement",
  "name",
  "numberOfItems",
  "object",
  "offeredBy",
  "orderDate",
  "orderNumber",
  "orderQuantity",
  "orderStatus",
  "orderedItem",
  "paymentDueDate",
  "paymentMethod",
  "paymentStatus",
  "postalCode",
  "price",
  "priceCurrency",
  "quantity",
  "ratingCount",
  "ratingValue",
  "recipient",
  "result",
  "reviewCount",
  "seller",
  "sender",
  "sku",
  "startTime",
  "status",
  "streetAddress",
  "target",
  "telephone",
  "text",
  "totalPaymentDue",
  "totalPrice",
  "unitCode",
  "unitText",
  "value",
  "worstRating"
]);

/** Schema.org Enumeration types whose members are compiled into facts, negations, and lexicon entries. */
export const TARGET_ENUMERATION_TYPES: ReadonlySet<string> = new Set([
  "ItemAvailability",
  "ActionStatusType",
  "OrderStatus"
]);

export type EnumSemanticOverride = {
  readonly polarity: Polarity;
  readonly extraSurfaceForms?: readonly string[];
  readonly negatesConcepts?: readonly string[];
  readonly negatesFactTarget?: string;
};

export const ENUM_SEMANTICS: Readonly<Record<string, EnumSemanticOverride>> = {
  InStock: { polarity: "positive", extraSurfaceForms: ["in stock"] },
  OutOfStock: {
    polarity: "negative",
    extraSurfaceForms: ["out of stock"],
    negatesConcepts: ["available"],
    negatesFactTarget: "available"
  },
  SoldOut: {
    polarity: "negative",
    extraSurfaceForms: ["sold out"],
    negatesConcepts: ["available"],
    negatesFactTarget: "available"
  },
  Discontinued: {
    polarity: "negative",
    extraSurfaceForms: ["discontinued"],
    negatesConcepts: ["available"],
    negatesFactTarget: "available"
  },
  BackOrder: {
    polarity: "negative",
    extraSurfaceForms: ["back order", "backorder", "backordered"],
    negatesConcepts: ["available"],
    negatesFactTarget: "available"
  },
  LimitedAvailability: {
    polarity: "neutral",
    extraSurfaceForms: ["limited availability", "limited stock"]
  },
  PreOrder: { polarity: "neutral", extraSurfaceForms: ["pre order", "preorder"] },
  PreSale: { polarity: "neutral", extraSurfaceForms: ["pre sale", "presale"] },
  InStoreOnly: { polarity: "neutral", extraSurfaceForms: ["in store only"] },
  MadeToOrder: { polarity: "neutral", extraSurfaceForms: ["made to order"] },
  Reserved: { polarity: "neutral", extraSurfaceForms: ["reserved"] },
  CompletedActionStatus: {
    polarity: "positive",
    extraSurfaceForms: ["completed action", "action completed"]
  },
  ActiveActionStatus: {
    polarity: "neutral",
    extraSurfaceForms: ["active action", "in progress"]
  },
  PotentialActionStatus: {
    polarity: "neutral",
    extraSurfaceForms: ["potential action", "pending action"]
  },
  FailedActionStatus: {
    polarity: "negative",
    extraSurfaceForms: ["failed action", "action failed"],
    negatesConcepts: ["completed_action_status"],
    negatesFactTarget: "completed_action_status"
  },
  OrderDelivered: {
    polarity: "positive",
    extraSurfaceForms: ["order delivered", "package delivered"]
  },
  OrderCancelled: {
    polarity: "negative",
    extraSurfaceForms: ["order cancelled", "order canceled"],
    negatesConcepts: ["order_confirmed", "order_delivered"],
    negatesFactTarget: "order_delivered"
  },
  OrderProblem: {
    polarity: "negative",
    extraSurfaceForms: ["order problem", "order issue"],
    negatesConcepts: ["order_delivered"],
    negatesFactTarget: "order_delivered"
  },
  OrderReturned: {
    polarity: "negative",
    extraSurfaceForms: ["order returned"],
    negatesConcepts: ["order_delivered"],
    negatesFactTarget: "order_delivered"
  },
  OrderInTransit: {
    polarity: "neutral",
    extraSurfaceForms: ["order in transit", "in transit"]
  },
  OrderPaymentDue: {
    polarity: "neutral",
    extraSurfaceForms: ["order payment due", "payment due"]
  },
  OrderPickupAvailable: {
    polarity: "positive",
    extraSurfaceForms: ["order pickup available", "ready for pickup"]
  },
  OrderProcessing: {
    polarity: "neutral",
    extraSurfaceForms: ["order processing", "processing order"]
  }
};
