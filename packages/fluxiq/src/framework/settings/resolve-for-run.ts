// The run-level resolver (settings plan, "The resolver"), the successor of
// `offline-settings/for-project.ts`: it gathers the server layer bound to the service, the panel's
// values (workspace, project, and the person's, Flow's and task's own) and the calling context's
// layers (client, FluxNode, run), and returns every effective value with the layer that set it.

import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import type { ResolvedSettings, SettingsLayers } from "@fluxiq/contracts/settings";
import { SettingsBinding } from "./binding.ts";
import { SettingsCallerFrame } from "./caller-layers.ts";

/** Which project an attempt is in, and the Flow, task and person it is for, when it knows them. */
export type SettingsRunScope = { readonly projectId: string; readonly flowId?: string | undefined; readonly taskId?: string | undefined; readonly personId?: string | undefined };

/** Every setting for an attempt in `scope` of `owner` (a service). */
export async function resolveSettingsForRun(owner: object, scope: SettingsRunScope): Promise<ResolvedSettings> {
  const { server, panel } = SettingsBinding.of(owner);
  const [workspace, project, person, flow, task] = await Promise.all([
    panel.workspace(),
    panel.project(scope.projectId),
    scope.personId === undefined ? undefined : panel.scoped("person", scope.personId),
    scope.flowId === undefined ? undefined : panel.scoped("flow", scope.flowId),
    scope.taskId === undefined ? undefined : panel.scoped("task", scope.taskId)
  ]);
  const layers: SettingsLayers = {
    server,
    workspace: { values: workspace, ...(person === undefined ? {} : { scoped: { person: { values: person, from: `person:${scope.personId}` } } }) },
    project: {
      values: project,
      scoped: {
        ...(flow === undefined ? {} : { flow: { values: flow, from: `flow:${scope.flowId}` } }),
        ...(task === undefined ? {} : { task: { values: task, from: `task:${scope.taskId}` } })
      }
    },
    ...SettingsCallerFrame.current()
  };
  return resolveSettings({ registry: SETTINGS_REGISTRY, layers });
}
