/** The Data page for a project, Flow or run: `/data?project=&flow=&run=`, each only when known (G8). */
export function dataHref(target: { projectId?: string | undefined; flowId?: string | undefined; runId?: string | undefined } = {}): string {
  const query = new URLSearchParams();
  if (target.projectId) query.set("project", target.projectId);
  if (target.flowId) query.set("flow", target.flowId);
  if (target.runId) query.set("run", target.runId);
  const search = query.toString();
  return search ? `/data?${search}` : "/data";
}
