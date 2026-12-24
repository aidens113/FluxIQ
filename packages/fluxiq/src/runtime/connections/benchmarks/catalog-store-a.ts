import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  createSharedBenchmarkEnvironment,
  type SharedBenchmarkActions
} from "./shared-environment.ts";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "./simulator.ts";

type CatalogItemEntry = {
  readonly label: string;
  readonly price: number;
  readonly category: string;
  readonly summary: string;
  readonly internalTag: string;
};

const CATALOG_ITEMS: Readonly<Record<string, CatalogItemEntry>> = {
  kettle: {
    label: "Copper Pour-Over Kettle",
    price: 48.5,
    category: "kitchenware",
    summary: "Brushed copper kettle, 800ml capacity",
    internalTag: "sku-kettle-01"
  },
  mug: {
    label: "Stoneware Travel Mug",
    price: 19.25,
    category: "drinkware",
    summary: "Double-walled stoneware mug, 350ml",
    internalTag: "sku-mug-03"
  }
};

function readSelectedItem(state: Readonly<Record<string, JsonValue>>): CatalogItemEntry {
  const key = typeof state.basketItem === "string" ? state.basketItem : "kettle";
  return CATALOG_ITEMS[key] ?? CATALOG_ITEMS.kettle!;
}

/** Storefront catalog scenario A: flat item rows, in-stock/out-of-stock states, item detail, basket, and lasting order commit. */
export function createCatalogStoreABenchmark(): SyntheticBenchmarkScenario<SharedBenchmarkActions> {
  const environment = createSharedBenchmarkEnvironment({
    id: "synthetic-catalog-a",
    title: "Catalog Store A",
    runtime: "synthetic-catalog-a"
  });

  const screens: Record<string, EnvironmentView> = {
    catalog_home: {
      settled: true,
      context: { screen: "catalog_home", store: "Northwind Goods", currency: "USD" },
      nodes: [
        {
          ref: "a-heading",
          attributes: { role: "heading", label: "Northwind Goods Catalog" }
        },
        {
          ref: "a-item-kettle",
          attributes: {
            role: "catalog_item",
            label: "Copper Pour-Over Kettle",
            status: "In Stock",
            price: 48.5,
            category: "kitchenware",
            internalTag: "sku-kettle-01"
          },
          actions: ["activate"]
        },
        {
          ref: "a-item-grinder",
          attributes: {
            role: "catalog_item",
            label: "Cast Iron Burr Grinder",
            status: "Out of Stock",
            price: 129,
            disabled: true,
            category: "kitchenware",
            internalTag: "sku-grinder-02"
          },
          actions: ["activate"]
        },
        {
          ref: "a-item-mug",
          attributes: {
            role: "catalog_item",
            label: "Stoneware Travel Mug",
            status: "In Stock",
            price: 19.25,
            category: "drinkware",
            internalTag: "sku-mug-03"
          },
          actions: ["activate"]
        },
        {
          ref: "a-open-basket",
          attributes: {
            role: "control",
            label: "View Basket (0)",
            status: "empty",
            internalTag: "nav-basket-a"
          },
          actions: ["activate"]
        }
      ]
    },
    detail_kettle: {
      settled: true,
      context: { screen: "detail_kettle", store: "Northwind Goods", item: "Copper Pour-Over Kettle" },
      nodes: [
        {
          ref: "a-detail-title",
          attributes: { role: "heading", label: "Copper Pour-Over Kettle" }
        },
        {
          ref: "a-detail-summary",
          attributes: {
            role: "summary",
            label: "Brushed copper kettle, 800ml capacity",
            status: "In Stock",
            price: 48.5,
            category: "kitchenware",
            internalTag: "sku-kettle-01"
          }
        },
        {
          ref: "a-add-kettle",
          attributes: {
            role: "control",
            label: "Add to Basket",
            category: "kitchenware",
            internalTag: "act-add-kettle"
          },
          actions: ["activate"]
        },
        {
          ref: "a-back-catalog",
          attributes: { role: "control", label: "Return to Catalog", internalTag: "nav-back-a" },
          actions: ["activate"]
        }
      ]
    },
    detail_mug: {
      settled: true,
      context: { screen: "detail_mug", store: "Northwind Goods", item: "Stoneware Travel Mug" },
      nodes: [
        {
          ref: "a-detail-title-mug",
          attributes: { role: "heading", label: "Stoneware Travel Mug" }
        },
        {
          ref: "a-detail-summary-mug",
          attributes: {
            role: "summary",
            label: "Double-walled stoneware mug, 350ml",
            status: "In Stock",
            price: 19.25,
            category: "drinkware",
            internalTag: "sku-mug-03"
          }
        },
        {
          ref: "a-add-mug",
          attributes: {
            role: "control",
            label: "Add to Basket",
            category: "drinkware",
            internalTag: "act-add-mug"
          },
          actions: ["activate"]
        },
        {
          ref: "a-back-catalog-mug",
          attributes: { role: "control", label: "Return to Catalog", internalTag: "nav-back-a" },
          actions: ["activate"]
        }
      ]
    },
    basket_review: {
      settled: true,
      context: { screen: "basket_review", store: "Northwind Goods" },
      nodes: [
        {
          ref: "a-basket-title",
          attributes: { role: "heading", label: "Your Basket" }
        },
        {
          ref: "a-basket-line",
          attributes: {
            role: "line_item",
            label: "Copper Pour-Over Kettle",
            status: "Ready",
            price: 48.5,
            category: "kitchenware",
            internalTag: "sku-kettle-01"
          }
        },
        {
          ref: "a-commit-order",
          attributes: {
            role: "control",
            label: "Place Order",
            internalTag: "act-commit-a"
          },
          actions: ["commit_order"]
        },
        {
          ref: "a-basket-back",
          attributes: { role: "control", label: "Continue Browsing", internalTag: "nav-browse-a" },
          actions: ["activate"]
        }
      ]
    },
    order_confirmed: {
      settled: true,
      context: { screen: "order_confirmed", store: "Northwind Goods" },
      nodes: [
        {
          ref: "a-confirmed-banner",
          attributes: { role: "banner", label: "Order Confirmed", status: "complete" }
        },
        {
          ref: "a-receipt",
          attributes: {
            role: "summary",
            label: "Order placed for Copper Pour-Over Kettle",
            status: "paid",
            price: 48.5,
            category: "kitchenware",
            internalTag: "receipt-a"
          }
        }
      ]
    }
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "catalog_home",
    initialState: { basketCount: 0, basketItem: "" },
    renderScreen(screen, baseView, state) {
      if (screen === "catalog_home") {
        const count = typeof state.basketCount === "number" ? state.basketCount : 0;
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) =>
            node.ref === "a-open-basket"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    label: `View Basket (${count})`,
                    status: count > 0 ? "ready" : "empty"
                  }
                }
              : node
          )
        };
      }
      if (screen === "basket_review") {
        const item = readSelectedItem(state);
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) =>
            node.ref === "a-basket-line"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    label: item.label,
                    price: item.price,
                    category: item.category,
                    internalTag: item.internalTag
                  }
                }
              : node
          )
        };
      }
      if (screen === "order_confirmed") {
        const item = readSelectedItem(state);
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) =>
            node.ref === "a-receipt"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    label: `Order placed for ${item.label}`,
                    price: item.price,
                    category: item.category
                  }
                }
              : node
          )
        };
      }
      return baseView;
    },
    transitions: [
      { from: "catalog_home", action: "activate", targetRef: "a-item-kettle", to: "detail_kettle" },
      { from: "catalog_home", action: "activate", targetRef: "a-item-mug", to: "detail_mug" },
      {
        from: "catalog_home",
        action: "activate",
        targetRef: "a-open-basket",
        resolve: ({ state }) => {
          if (typeof state.basketCount === "number" && state.basketCount > 0) {
            return { nextScreen: "basket_review" };
          }
          return { error: "Basket is currently empty." };
        }
      },
      {
        from: "detail_kettle",
        action: "activate",
        targetRef: "a-add-kettle",
        resolve: () => ({ nextScreen: "basket_review", setState: { basketCount: 1, basketItem: "kettle" } })
      },
      {
        from: "detail_mug",
        action: "activate",
        targetRef: "a-add-mug",
        resolve: () => ({ nextScreen: "basket_review", setState: { basketCount: 1, basketItem: "mug" } })
      },
      { from: ["detail_kettle", "detail_mug"], action: "activate", targetRef: ["a-back-catalog", "a-back-catalog-mug"], to: "catalog_home" },
      { from: "basket_review", action: "activate", targetRef: "a-basket-back", to: "catalog_home" },
      {
        from: "basket_review",
        action: "commit_order",
        targetRef: "a-commit-order",
        resolve: () => ({ nextScreen: "order_confirmed", setState: { orderCommitted: true } })
      }
    ]
  };

  return {
    id: "catalog-store-a",
    title: "Catalog Store A",
    description: "Flat storefront catalog with in-stock and out-of-stock items, detail screen, basket review, and lasting order commit.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "activate", params: { target: "a-item-kettle" } },
      { action: "activate", params: { target: "a-add-kettle" } },
      { action: "commit_order", params: { target: "a-commit-order" } }
    ],
    expectedFinalScreen: "order_confirmed"
  };
}
