import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  createSharedBenchmarkEnvironment,
  type SharedBenchmarkActions
} from "./shared-environment.ts";
import type { SyntheticBenchmarkScenario, SyntheticWorldSpec } from "./simulator.ts";

type DirectoryRecord = {
  readonly ref: string;
  readonly id: string;
  readonly label: string;
  readonly defaultStatus: string;
  readonly category: string;
  readonly slice: 1 | 2;
};

const DIRECTORY_RECORDS: readonly DirectoryRecord[] = [
  { ref: "d-rec-101", id: "INC-101", label: "INC-101 Sensor Drift", defaultStatus: "open", category: "hardware", slice: 1 },
  { ref: "d-rec-102", id: "INC-102", label: "INC-102 Delayed Sync", defaultStatus: "open", category: "storage", slice: 1 },
  { ref: "d-rec-103", id: "INC-103", label: "INC-103 Thermal Spike", defaultStatus: "urgent", category: "power", slice: 2 },
  { ref: "d-rec-104", id: "INC-104", label: "INC-104 Calibration Due", defaultStatus: "open", category: "hardware", slice: 2 }
];

function recordStatus(record: DirectoryRecord, state: Readonly<Record<string, JsonValue>>): string {
  const triaged = Array.isArray(state.triagedIds) ? state.triagedIds : [];
  return triaged.includes(record.id) ? "triaged" : record.defaultStatus;
}

function findRecordByRef(ref: string): DirectoryRecord | undefined {
  return DIRECTORY_RECORDS.find((entry) => entry.ref === ref);
}

function buildDataPayload(slice: 1 | 2, state: Readonly<Record<string, JsonValue>>): JsonObject {
  const rows = DIRECTORY_RECORDS.filter((entry) => entry.slice === slice).map((entry) => ({
    id: entry.id,
    label: entry.label,
    status: recordStatus(entry, state),
    category: entry.category
  }));

  return {
    columns: [
      { key: "id", label: "Record ID", identifies: true },
      { key: "label", label: "Title", attribute: "label" },
      { key: "status", label: "Status", attribute: "status" },
      { key: "category", label: "Category", attribute: "category" }
    ],
    rows,
    coverage: { complete: true, more: slice === 1 },
    list: { key: "incident-triage-queue", place: `part=${slice}` }
  };
}

/** Multi-view directory returning structured rows across two slices plus an item triage workflow. */
export function createPaginatedDirectoryBenchmark(): SyntheticBenchmarkScenario<SharedBenchmarkActions> {
  const environment = createSharedBenchmarkEnvironment({
    id: "synthetic-directory",
    title: "Sliced Record Directory",
    runtime: "synthetic-directory"
  });

  const buildSliceView = (slice: 1 | 2, state: Readonly<Record<string, JsonValue>>): EnvironmentView => {
    const entries = DIRECTORY_RECORDS.filter((entry) => entry.slice === slice);
    const navNode =
      slice === 1
        ? {
            ref: "d-next-slice",
            attributes: { role: "control", label: "Next Part", internalTag: "dir-next" },
            actions: ["activate"]
          }
        : {
            ref: "d-prev-slice",
            attributes: { role: "control", label: "Previous Part", internalTag: "dir-prev" },
            actions: ["activate"]
          };

    return {
      settled: true,
      context: {
        screen: `directory_slice_${slice}`,
        directory: "Incident Triage Queue",
        slice: `${slice} of 2`
      },
      nodes: [
        {
          ref: `d-heading-${slice}`,
          attributes: { role: "heading", label: `Incident Triage Directory — Part ${slice} of 2` }
        },
        {
          ref: `d-list-${slice}`,
          attributes: {
            role: "record_list",
            label: `Active Incidents (Part ${slice})`,
            status: "loaded",
            category: "incidents",
            internalTag: `dir-slice-${slice}`
          },
          actions: ["read_list"],
          children: entries.map((entry) => ({
            ref: entry.ref,
            attributes: {
              role: "record_row",
              label: entry.label,
              status: recordStatus(entry, state),
              category: entry.category,
              internalTag: entry.id
            },
            actions: ["activate"]
          }))
        },
        navNode
      ]
    };
  };

  const initialState: Readonly<Record<string, JsonValue>> = {
    selectedRef: "d-rec-103",
    lastSlice: 1,
    triagedIds: []
  };

  const screens: Record<string, EnvironmentView> = {
    directory_slice_1: buildSliceView(1, initialState),
    directory_slice_2: buildSliceView(2, initialState),
    triage_detail: {
      settled: true,
      context: { screen: "triage_detail", directory: "Incident Triage Queue" },
      nodes: [
        {
          ref: "d-triage-heading",
          attributes: {
            role: "heading",
            label: "INC-103 Thermal Spike",
            status: "urgent",
            category: "power",
            internalTag: "INC-103"
          }
        },
        {
          ref: "d-mark-triaged",
          attributes: {
            role: "control",
            label: "Mark Triaged",
            internalTag: "act-triage"
          },
          actions: ["activate"]
        },
        {
          ref: "d-back-directory",
          attributes: {
            role: "control",
            label: "Return to Directory",
            internalTag: "nav-dir-return"
          },
          actions: ["activate"]
        }
      ]
    },
    triage_confirmed: {
      settled: true,
      context: { screen: "triage_confirmed", directory: "Incident Triage Queue" },
      nodes: [
        {
          ref: "d-triage-banner",
          attributes: {
            role: "banner",
            label: "INC-103 Thermal Spike marked triaged",
            status: "triaged",
            category: "power",
            internalTag: "triage-done"
          }
        },
        {
          ref: "d-confirmed-return",
          attributes: {
            role: "control",
            label: "Return to Directory",
            internalTag: "nav-dir-after-triage"
          },
          actions: ["activate"]
        }
      ]
    }
  };

  const worldSpec: SyntheticWorldSpec = {
    screens,
    start: "directory_slice_1",
    initialState,
    renderScreen(screen, baseView, state) {
      if (screen === "directory_slice_1") return buildSliceView(1, state);
      if (screen === "directory_slice_2") return buildSliceView(2, state);
      const selectedRef = typeof state.selectedRef === "string" ? state.selectedRef : "d-rec-103";
      const record = findRecordByRef(selectedRef) ?? DIRECTORY_RECORDS[2]!;
      const status = recordStatus(record, state);
      if (screen === "triage_detail") {
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) =>
            node.ref === "d-triage-heading"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    label: record.label,
                    status,
                    category: record.category,
                    internalTag: record.id
                  }
                }
              : node
          )
        };
      }
      if (screen === "triage_confirmed") {
        return {
          ...baseView,
          nodes: baseView.nodes.map((node) =>
            node.ref === "d-triage-banner"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    label: `${record.label} marked triaged`,
                    category: record.category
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
        from: "directory_slice_1",
        action: "read_list",
        targetRef: "d-list-1",
        resolve: ({ state }) => ({
          nextScreen: "directory_slice_1",
          data: buildDataPayload(1, state)
        })
      },
      {
        from: "directory_slice_2",
        action: "read_list",
        targetRef: "d-list-2",
        resolve: ({ state }) => ({
          nextScreen: "directory_slice_2",
          data: buildDataPayload(2, state)
        })
      },
      {
        from: "directory_slice_1",
        action: "activate",
        targetRef: "d-next-slice",
        resolve: () => ({ nextScreen: "directory_slice_2", setState: { lastSlice: 2 } })
      },
      {
        from: "directory_slice_2",
        action: "activate",
        targetRef: "d-prev-slice",
        resolve: () => ({ nextScreen: "directory_slice_1", setState: { lastSlice: 1 } })
      },
      {
        from: ["directory_slice_1", "directory_slice_2"],
        action: "activate",
        targetRef: DIRECTORY_RECORDS.map((entry) => entry.ref),
        resolve: ({ targetRef, screen }) => ({
          nextScreen: "triage_detail",
          setState: {
            selectedRef: targetRef ?? "d-rec-103",
            lastSlice: screen === "directory_slice_2" ? 2 : 1
          }
        })
      },
      {
        from: "triage_detail",
        action: "activate",
        targetRef: "d-mark-triaged",
        resolve: ({ state }) => {
          const selectedRef = typeof state.selectedRef === "string" ? state.selectedRef : "d-rec-103";
          const record = findRecordByRef(selectedRef) ?? DIRECTORY_RECORDS[2]!;
          const existing = Array.isArray(state.triagedIds) ? state.triagedIds : [];
          const nextTriaged = existing.includes(record.id) ? existing : [...existing, record.id];
          return {
            nextScreen: "triage_confirmed",
            setState: { triagedIds: nextTriaged }
          };
        }
      },
      {
        from: ["triage_detail", "triage_confirmed"],
        action: "activate",
        targetRef: ["d-back-directory", "d-confirmed-return"],
        resolve: ({ state }) => ({
          nextScreen: state.lastSlice === 2 ? "directory_slice_2" : "directory_slice_1"
        })
      }
    ]
  };

  return {
    id: "paginated-directory",
    title: "Multi-Slice Record Directory",
    description: "Two-part record directory returning structured data rows on each slice plus an incident triage flow.",
    environment,
    worldSpec,
    goldenPath: [
      { action: "read_list", params: { target: "d-list-1" } },
      { action: "activate", params: { target: "d-next-slice" } },
      { action: "read_list", params: { target: "d-list-2" } },
      { action: "activate", params: { target: "d-rec-103" } },
      { action: "activate", params: { target: "d-mark-triaged" } }
    ],
    expectedFinalScreen: "triage_confirmed"
  };
}
