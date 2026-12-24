import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  createSharedBenchmarkEnvironment,
  type SharedBenchmarkActions
} from "./shared-environment.ts";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "./simulator.ts";

function readField(state: Readonly<Record<string, JsonValue>>, key: string): string {
  const raw = state[key];
  return typeof raw === "string" ? raw : "";
}

function findMissingRequiredFields(state: Readonly<Record<string, JsonValue>>): string[] {
  const missing: string[] = [];
  if (readField(state, "requester").trim() === "") missing.push("Requester Full Name");
  if (readField(state, "department").trim() === "") missing.push("Department Code");
  return missing;
}

/** Multi-field intake form with required-field validation error state and recovery to confirmation state. */
export function createFormSubmissionBenchmark(): SyntheticBenchmarkScenario<SharedBenchmarkActions> {
  const environment = createSharedBenchmarkEnvironment({
    id: "synthetic-form-entry",
    title: "Form Submission Workflow",
    runtime: "synthetic-form-entry"
  });

  const buildFormNodes = (state: Readonly<Record<string, JsonValue>>, showErrors: boolean) => {
    const requester = readField(state, "requester");
    const department = readField(state, "department");
    const notes = readField(state, "notes");
    const missing = findMissingRequiredFields(state);

    const nodes: EnvironmentView["nodes"] = [
      {
        ref: "f-heading",
        attributes: { role: "heading", label: "Equipment Dispatch Request" }
      }
    ];

    if (showErrors) {
      nodes.push({
        ref: "f-error-banner",
        attributes: {
          role: "alert",
          label: `Validation failed — missing required fields: ${missing.join(", ")}`,
          status: "validation_error",
          internalTag: "form-alert"
        }
      });
    }

    nodes.push(
      {
        ref: "f-requester",
        attributes: {
          role: "text_field",
          label: "Requester Full Name (Required)",
          status: showErrors && requester.trim() === "" ? "invalid" : "required",
          value: requester,
          category: "identity",
          internalTag: "field-requester"
        },
        actions: ["enter_text"]
      },
      {
        ref: "f-department",
        attributes: {
          role: "text_field",
          label: "Department Code (Required)",
          status: showErrors && department.trim() === "" ? "invalid" : "required",
          value: department,
          category: "routing",
          internalTag: "field-department"
        },
        actions: ["enter_text"]
      },
      {
        ref: "f-notes",
        attributes: {
          role: "text_field",
          label: "Delivery Notes (Optional)",
          status: "optional",
          value: notes,
          category: "details",
          internalTag: "field-notes"
        },
        actions: ["enter_text"]
      },
      {
        ref: "f-submit",
        attributes: {
          role: "control",
          label: "Submit Dispatch Request",
          internalTag: "act-submit-form"
        },
        actions: ["activate"]
      }
    );

    return nodes;
  };

  const emptyState: Readonly<Record<string, JsonValue>> = {
    requester: "",
    department: "",
    notes: ""
  };

  const screens: Record<string, EnvironmentView> = {
    intake_form: {
      settled: true,
      context: { screen: "intake_form", workflow: "Equipment Dispatch Request" },
      nodes: buildFormNodes(emptyState, false)
    },
    intake_form_error: {
      settled: true,
      context: { screen: "intake_form_error", workflow: "Equipment Dispatch Request", validation: "failed" },
      nodes: buildFormNodes(emptyState, true)
    },
    submission_confirmed: {
      settled: true,
      context: { screen: "submission_confirmed", workflow: "Equipment Dispatch Request" },
      nodes: [
        {
          ref: "f-confirm-banner",
          attributes: {
            role: "banner",
            label: "Dispatch Request Accepted",
            status: "confirmed",
            internalTag: "form-confirmed"
          }
        },
        {
          ref: "f-confirm-summary",
          attributes: {
            role: "summary",
            label: "Queued for dispatch",
            status: "queued",
            category: "routing",
            internalTag: "form-receipt"
          }
        }
      ]
    }
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "intake_form",
    initialState: emptyState,
    renderScreen(screen, baseView, state) {
      if (screen === "intake_form") {
        return { ...baseView, nodes: buildFormNodes(state, false) };
      }
      if (screen === "intake_form_error") {
        return { ...baseView, nodes: buildFormNodes(state, true) };
      }
      if (screen === "submission_confirmed") {
        const requester = readField(state, "requester");
        const department = readField(state, "department");
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) =>
            node.ref === "f-confirm-summary"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    label: `Queued for ${requester} (${department})`
                  }
                }
              : node
          )
        };
      }
      return baseView;
    },
    transitions: [
      {
        from: ["intake_form", "intake_form_error"],
        action: "enter_text",
        targetRef: "f-requester",
        resolve: ({ screen, params }) => ({
          nextScreen: screen,
          setState: { requester: typeof params.text === "string" ? params.text : "" }
        })
      },
      {
        from: ["intake_form", "intake_form_error"],
        action: "enter_text",
        targetRef: "f-department",
        resolve: ({ screen, params }) => ({
          nextScreen: screen,
          setState: { department: typeof params.text === "string" ? params.text : "" }
        })
      },
      {
        from: ["intake_form", "intake_form_error"],
        action: "enter_text",
        targetRef: "f-notes",
        resolve: ({ screen, params }) => ({
          nextScreen: screen,
          setState: { notes: typeof params.text === "string" ? params.text : "" }
        })
      },
      {
        from: ["intake_form", "intake_form_error"],
        action: "activate",
        targetRef: "f-submit",
        resolve: ({ state }) => {
          const missing = findMissingRequiredFields(state);
          if (missing.length > 0) {
            return { nextScreen: "intake_form_error" };
          }
          return { nextScreen: "submission_confirmed", setState: { submitted: true } };
        }
      }
    ]
  };

  return {
    id: "form-submission",
    title: "Form Submission Workflow",
    description: "Multi-field intake form that surfaces a validation error state when a required field is blank, then confirms once completed.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "enter_text", params: { target: "f-requester", text: "Jordan Vance" } },
      { action: "activate", params: { target: "f-submit" } },
      { action: "enter_text", params: { target: "f-department", text: "OPS-42" } },
      { action: "enter_text", params: { target: "f-notes", text: "Deliver to loading dock B" } },
      { action: "activate", params: { target: "f-submit" } }
    ],
    expectedFinalScreen: "submission_confirmed"
  };
}
