import type { AutomationStudioService } from "../../framework/automation-service/service.ts";

/**
 * What the export reads from one opened workspace: its projects and Flows,
 * and its run datasets as complete JSON streams. The caller opens the
 * workspace (an offline instance on its root) and closes it.
 */
export type AccountExportFlowSource = Pick<AutomationStudioService, "listProjects" | "listFlows"> & {
  runDatasets: Pick<AutomationStudioService["runDatasets"], "listProjectDatasets" | "listDatasetRuns" | "streamRunDataset">;
};

/** An opened workspace, and how to close it. */
export type AccountExportWorkspace = { flows: AccountExportFlowSource; close(): Promise<void> };

export type AccountExportInput = {
  /** The data root that holds the platform's state directory and, under `service`, `workspaces/`. */
  rootDir: string;
  accountId: string;
  /** The file to write; must not exist. Written owner-only. */
  out: string;
  /** Opens one workspace's root offline for reading. */
  openWorkspace(workspace: { workspaceId: string; rootDir: string }): Promise<AccountExportWorkspace>;
  stateDirName?: string;
  now?: () => Date;
};

/** What `exportAccount` reports: counts only. */
export type AccountExportResult = {
  out: string;
  accountId: string;
  workspaces: number;
  projects: number;
  flows: number;
  datasets: number;
  runs: number;
  keys: number;
};
