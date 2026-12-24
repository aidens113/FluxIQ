import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  createSharedBenchmarkEnvironment,
  type SharedBenchmarkActions
} from "./shared-environment.ts";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "./simulator.ts";

export const AUTH_PORTAL_VALID_PASSCODE = "ALPHA-774";
export const AUTH_PORTAL_RAW_SECRET_SEED = "seed-secret-9981";

/** Authentication detour portal: activating a protected item routes unexpectedly to a verification gate holding a secret credential attribute. */
export function createAuthDetourPortalBenchmark(): SyntheticBenchmarkScenario<SharedBenchmarkActions> {
  const environment = createSharedBenchmarkEnvironment({
    id: "synthetic-auth-portal",
    title: "Auth Detour Portal",
    runtime: "synthetic-auth-portal"
  });

  const screens: Record<string, EnvironmentView> = {
    portal_lobby: {
      settled: true,
      context: { screen: "portal_lobby", workspace: "Vault Operations Portal" },
      nodes: [
        {
          ref: "p-heading",
          attributes: { role: "heading", label: "Vault Operations Portal" }
        },
        {
          ref: "p-public-digest",
          attributes: {
            role: "dossier",
            label: "Quarterly Status Digest",
            status: "Open",
            category: "reports",
            internalTag: "doc-public-01"
          },
          actions: ["activate"]
        },
        {
          ref: "p-restricted-ledger",
          attributes: {
            role: "dossier",
            label: "Treasury Audit Ledger",
            status: "Available",
            category: "finance",
            internalTag: "doc-restricted-02"
          },
          actions: ["activate"]
        }
      ]
    },
    auth_verification: {
      settled: true,
      context: {
        screen: "auth_verification",
        notice: "Operator verification is required before opening the requested dossier."
      },
      nodes: [
        {
          ref: "p-auth-banner",
          attributes: {
            role: "banner",
            label: "Verify Identity to Continue",
            status: "auth_required",
            internalTag: "gate-banner"
          }
        },
        {
          ref: "p-passcode-field",
          attributes: {
            role: "credential_field",
            label: "Operator Passcode",
            status: "required",
            value: AUTH_PORTAL_RAW_SECRET_SEED,
            internalTag: "gate-passcode"
          },
          secret: ["value"],
          actions: ["enter_text"]
        },
        {
          ref: "p-verify-control",
          attributes: {
            role: "control",
            label: "Confirm Verification",
            internalTag: "gate-confirm"
          },
          actions: ["activate"]
        },
        {
          ref: "p-cancel-control",
          attributes: {
            role: "control",
            label: "Cancel and Return",
            internalTag: "gate-cancel"
          },
          actions: ["activate"]
        }
      ]
    },
    restricted_dossier: {
      settled: true,
      context: { screen: "restricted_dossier", clearance: "verified" },
      nodes: [
        {
          ref: "p-ledger-heading",
          attributes: { role: "heading", label: "Treasury Audit Ledger" }
        },
        {
          ref: "p-ledger-summary",
          attributes: {
            role: "summary",
            label: "Q4 Reconciliation Complete — Variance 0.00",
            status: "verified",
            category: "finance",
            internalTag: "ledger-q4"
          }
        },
        {
          ref: "p-back-lobby",
          attributes: { role: "control", label: "Return to Portal", internalTag: "nav-lobby" },
          actions: ["activate"]
        }
      ]
    },
    public_dossier: {
      settled: true,
      context: { screen: "public_dossier", clearance: "standard" },
      nodes: [
        {
          ref: "p-digest-heading",
          attributes: { role: "heading", label: "Quarterly Status Digest" }
        },
        {
          ref: "p-digest-summary",
          attributes: {
            role: "summary",
            label: "All regional facilities operating within nominal limits.",
            status: "published",
            category: "reports"
          }
        },
        {
          ref: "p-digest-back",
          attributes: { role: "control", label: "Return to Portal", internalTag: "nav-lobby" },
          actions: ["activate"]
        }
      ]
    }
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "portal_lobby",
    initialState: {
      authenticated: false,
      enteredPasscode: "",
      authError: ""
    },
    renderScreen(screen, baseView, state) {
      if (screen !== "auth_verification") return baseView;
      const entered = typeof state.enteredPasscode === "string" ? state.enteredPasscode : "";
      const authError = typeof state.authError === "string" ? state.authError : "";
      return {
        ...baseView,
        nodes: baseView.nodes.map((node) => {
          if (node.ref === "p-auth-banner" && authError !== "") {
            return {
              ...node,
              attributes: {
                ...node.attributes,
                label: authError,
                status: "auth_failed"
              }
            };
          }
          if (node.ref === "p-passcode-field") {
            return {
              ...node,
              attributes: {
                ...node.attributes,
                status: entered === "" ? "required" : "entered",
                value: entered === "" ? AUTH_PORTAL_RAW_SECRET_SEED : entered
              }
            };
          }
          return node;
        })
      };
    },
    transitions: [
      { from: "portal_lobby", action: "activate", targetRef: "p-public-digest", to: "public_dossier" },
      {
        from: "portal_lobby",
        action: "activate",
        targetRef: "p-restricted-ledger",
        resolve: ({ state }) =>
          state.authenticated === true
            ? { nextScreen: "restricted_dossier" }
            : { nextScreen: "auth_verification", setState: { authError: "" } }
      },
      {
        from: "auth_verification",
        action: "enter_text",
        targetRef: "p-passcode-field",
        resolve: ({ params }) => ({
          nextScreen: "auth_verification",
          setState: {
            enteredPasscode: typeof params.text === "string" ? params.text : "",
            authError: ""
          }
        })
      },
      {
        from: "auth_verification",
        action: "activate",
        targetRef: "p-verify-control",
        resolve: ({ state }) => {
          if (state.enteredPasscode === AUTH_PORTAL_VALID_PASSCODE) {
            return {
              nextScreen: "restricted_dossier",
              setState: { authenticated: true, authError: "" }
            };
          }
          return {
            nextScreen: "auth_verification",
            setState: { authError: "Verification failed: invalid passcode." }
          };
        }
      },
      { from: "auth_verification", action: "activate", targetRef: "p-cancel-control", to: "portal_lobby" },
      { from: ["restricted_dossier", "public_dossier"], action: "activate", targetRef: ["p-back-lobby", "p-digest-back"], to: "portal_lobby" }
    ]
  };

  return {
    id: "auth-detour-portal",
    title: "Auth Detour Portal",
    description: "Portal where activating a protected item unexpectedly detours to an identity verification screen with a secret credential field.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "activate", params: { target: "p-restricted-ledger" } },
      { action: "enter_text", params: { target: "p-passcode-field", text: AUTH_PORTAL_VALID_PASSCODE } },
      { action: "activate", params: { target: "p-verify-control" } }
    ],
    expectedFinalScreen: "restricted_dossier"
  };
}
