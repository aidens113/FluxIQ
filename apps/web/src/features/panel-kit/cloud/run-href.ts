/** The one place a Flow is launched in the cloud (I-CLOUD-LINK): `/cloud/run`, with the project and Flow when known. */
export function cloudRunHref(target: { projectId?: string | undefined; flowId?: string | undefined } = {}): string {
  const query = new URLSearchParams();
  if (target.projectId) query.set("project", target.projectId);
  if (target.flowId) query.set("flow", target.flowId);
  const search = query.toString();
  return search ? `/cloud/run?${search}` : "/cloud/run";
}
