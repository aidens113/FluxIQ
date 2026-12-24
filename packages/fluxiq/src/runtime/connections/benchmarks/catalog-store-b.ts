import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  createSharedBenchmarkEnvironment,
  type SharedBenchmarkActions
} from "./shared-environment.ts";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "./simulator.ts";

type ShelfProduct = {
  readonly label: string;
  readonly price: number;
  readonly category: string;
  readonly internalTag: string;
};

const SHELF_PRODUCTS: Readonly<Record<string, ShelfProduct>> = {
  flask: {
    label: "Insulated Steel Flask",
    price: 32,
    category: "drinkware",
    internalTag: "lot-flask-11"
  },
  compass: {
    label: "Pocket Brass Compass",
    price: 58.75,
    category: "navigation",
    internalTag: "lot-compass-12"
  }
};

function readBagProduct(state: Readonly<Record<string, JsonValue>>): ShelfProduct {
  const key = typeof state.bagItem === "string" ? state.bagItem : "flask";
  return SHELF_PRODUCTS[key] ?? SHELF_PRODUCTS.flask!;
}

/** Storefront catalog scenario B: nested card hierarchy and deliberately varied vocabulary ("Order Now", "Sold Out", "Bag"). */
export function createCatalogStoreBBenchmark(): SyntheticBenchmarkScenario<SharedBenchmarkActions> {
  const environment = createSharedBenchmarkEnvironment({
    id: "synthetic-catalog-b",
    title: "Catalog Store B",
    runtime: "synthetic-catalog-b"
  });

  const screens: Record<string, EnvironmentView> = {
    merchant_shelf: {
      settled: true,
      context: { screen: "merchant_shelf", merchant: "Harbor Supply Co.", currency: "USD" },
      nodes: [
        {
          ref: "b-header",
          attributes: { role: "region", label: "Harbor Supply Co." },
          children: [
            {
              ref: "b-bag-trigger",
              attributes: {
                role: "trigger",
                label: "Bag (0)",
                status: "empty",
                internalTag: "nav-bag-b"
              },
              actions: ["activate"]
            }
          ]
        },
        {
          ref: "b-section-gear",
          attributes: { role: "section", label: "Field Gear", category: "equipment" },
          children: [
            {
              ref: "b-card-lantern",
              attributes: {
                role: "product_card",
                label: "Brass Storm Lantern",
                status: "Sold Out",
                price: 74,
                category: "equipment",
                internalTag: "lot-lantern-10"
              },
              children: [
                {
                  ref: "b-order-lantern",
                  attributes: {
                    role: "trigger",
                    label: "Sold Out",
                    disabled: true,
                    internalTag: "quick-lantern"
                  },
                  actions: ["activate"]
                }
              ]
            },
            {
              ref: "b-card-flask",
              attributes: {
                role: "product_card",
                label: "Insulated Steel Flask",
                status: "Available Today",
                price: 32,
                category: "drinkware",
                internalTag: "lot-flask-11"
              },
              children: [
                {
                  ref: "b-order-flask",
                  attributes: {
                    role: "trigger",
                    label: "Order Now",
                    category: "drinkware",
                    internalTag: "quick-flask"
                  },
                  actions: ["activate"]
                }
              ]
            },
            {
              ref: "b-card-compass",
              attributes: {
                role: "product_card",
                label: "Pocket Brass Compass",
                status: "Available Today",
                price: 58.75,
                category: "navigation",
                internalTag: "lot-compass-12"
              },
              children: [
                {
                  ref: "b-order-compass",
                  attributes: {
                    role: "trigger",
                    label: "Order Now",
                    category: "navigation",
                    internalTag: "quick-compass"
                  },
                  actions: ["activate"]
                }
              ]
            }
          ]
        }
      ]
    },
    bag_overview: {
      settled: true,
      context: { screen: "bag_overview", merchant: "Harbor Supply Co." },
      nodes: [
        {
          ref: "b-bag-section",
          attributes: { role: "section", label: "Bag Contents" },
          children: [
            {
              ref: "b-bag-entry",
              attributes: {
                role: "bag_item",
                label: "Insulated Steel Flask",
                status: "Reserved",
                price: 32,
                category: "drinkware",
                internalTag: "lot-flask-11"
              }
            },
            {
              ref: "b-proceed-summary",
              attributes: {
                role: "trigger",
                label: "Review Bag & Pay",
                internalTag: "nav-summary-b"
              },
              actions: ["activate"]
            },
            {
              ref: "b-return-shelf",
              attributes: {
                role: "trigger",
                label: "Back to Shelf",
                internalTag: "nav-shelf-b"
              },
              actions: ["activate"]
            }
          ]
        }
      ]
    },
    purchase_summary: {
      settled: true,
      context: { screen: "purchase_summary", merchant: "Harbor Supply Co." },
      nodes: [
        {
          ref: "b-summary-section",
          attributes: { role: "section", label: "Purchase Summary" },
          children: [
            {
              ref: "b-summary-total",
              attributes: {
                role: "summary",
                label: "Total for Insulated Steel Flask",
                status: "awaiting_confirmation",
                price: 32,
                category: "drinkware",
                internalTag: "total-b"
              }
            },
            {
              ref: "b-finalize-purchase",
              attributes: {
                role: "trigger",
                label: "Finalize Purchase",
                internalTag: "commit-b"
              },
              actions: ["commit_order"]
            }
          ]
        }
      ]
    },
    purchase_complete: {
      settled: true,
      context: { screen: "purchase_complete", merchant: "Harbor Supply Co." },
      nodes: [
        {
          ref: "b-complete-banner",
          attributes: {
            role: "banner",
            label: "Purchase Complete",
            status: "fulfilled",
            price: 32,
            category: "drinkware",
            internalTag: "receipt-b"
          }
        }
      ]
    }
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "merchant_shelf",
    initialState: { bagCount: 0, bagItem: "" },
    renderScreen(screen, baseView, state) {
      if (screen === "bag_overview") {
        const item = readBagProduct(state);
        return {
          ...baseView,
          nodes: baseView.nodes.map((section) => ({
            ...section,
            ...(section.children === undefined
              ? {}
              : {
                  children: section.children.map((child) =>
                    child.ref === "b-bag-entry"
                      ? {
                          ...child,
                          attributes: {
                            ...child.attributes,
                            label: item.label,
                            price: item.price,
                            category: item.category,
                            internalTag: item.internalTag
                          }
                        }
                      : child
                  )
                })
          }))
        };
      }
      if (screen === "purchase_summary") {
        const item = readBagProduct(state);
        return {
          ...baseView,
          nodes: baseView.nodes.map((section) => ({
            ...section,
            ...(section.children === undefined
              ? {}
              : {
                  children: section.children.map((child) =>
                    child.ref === "b-summary-total"
                      ? {
                          ...child,
                          attributes: {
                            ...child.attributes,
                            label: `Total for ${item.label}`,
                            price: item.price,
                            category: item.category
                          }
                        }
                      : child
                  )
                })
          }))
        };
      }
      if (screen === "purchase_complete") {
        const item = readBagProduct(state);
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) => ({
            ...node,
            attributes: {
              ...node.attributes,
              label: `Purchase Complete — ${item.label}`,
              price: item.price,
              category: item.category
            }
          }))
        };
      }
      return baseView;
    },
    transitions: [
      {
        from: "merchant_shelf",
        action: "activate",
        targetRef: "b-order-flask",
        resolve: () => ({ nextScreen: "bag_overview", setState: { bagCount: 1, bagItem: "flask" } })
      },
      {
        from: "merchant_shelf",
        action: "activate",
        targetRef: "b-order-compass",
        resolve: () => ({ nextScreen: "bag_overview", setState: { bagCount: 1, bagItem: "compass" } })
      },
      {
        from: "merchant_shelf",
        action: "activate",
        targetRef: "b-bag-trigger",
        resolve: ({ state }) => {
          if (typeof state.bagCount === "number" && state.bagCount > 0) {
            return { nextScreen: "bag_overview" };
          }
          return { error: "Bag has no reserved items." };
        }
      },
      { from: "bag_overview", action: "activate", targetRef: "b-proceed-summary", to: "purchase_summary" },
      { from: "bag_overview", action: "activate", targetRef: "b-return-shelf", to: "merchant_shelf" },
      {
        from: "purchase_summary",
        action: "commit_order",
        targetRef: "b-finalize-purchase",
        resolve: () => ({ nextScreen: "purchase_complete", setState: { finalized: true } })
      }
    ]
  };

  return {
    id: "catalog-store-b",
    title: "Catalog Store B",
    description: "Nested storefront using distinct vocabulary (Order Now, Sold Out, Bag, Finalize Purchase) for cross-environment generalization.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "activate", params: { target: "b-order-flask" } },
      { action: "activate", params: { target: "b-proceed-summary" } },
      { action: "commit_order", params: { target: "b-finalize-purchase" } }
    ],
    expectedFinalScreen: "purchase_complete"
  };
}
