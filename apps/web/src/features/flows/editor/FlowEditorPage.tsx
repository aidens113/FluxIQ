"use client";

import { useCallback } from "react";
import { useProgramTransport } from "../../automation-studio/data/use-program-transport";
import { EmptyState, ErrorState, LinkButton, PageLayout, SkeletonRows } from "../../panel-kit";
import { findFlowProject } from "../data";
import { useLoaded } from "../use-loaded";
import { FlowEditor } from "./FlowEditor";
import "../flows.css";

const BACK = { href: "/flows", label: "All Flows" };

/**
 * The editor's page. A link that names the project (`/flows/<id>?project=<id>`, the list's own)
 * opens at once; a link that names only the Flow (Home's) finds its project first.
 */
export function FlowEditorPage(props: { flowId: string; projectId?: string }) {
  const studio = useProgramTransport("automation-studio");
  const { flowId, projectId } = props;
  const found = useLoaded(projectId ? null : flowId, useCallback((signal: AbortSignal) => findFlowProject(studio, flowId, signal), [studio, flowId]));
  if (projectId) return <FlowEditor projectId={projectId} flowId={flowId} />;
  if (found.state === "loading") return <PageLayout title="Flow" back={BACK}><SkeletonRows label="Finding this Flow…" /></PageLayout>;
  if (found.state === "error") {
    return <PageLayout title="Flow" back={BACK}><ErrorState title="This Flow could not be found" message={found.message} onRetry={found.reload} /></PageLayout>;
  }
  if (!found.data) {
    return (
      <PageLayout title="Flow not found" back={BACK}>
        <EmptyState title="No project you can open holds this Flow" description="It may have been deleted." action={<LinkButton href="/flows">See your Flows</LinkButton>} />
      </PageLayout>
    );
  }
  return <FlowEditor projectId={found.data} flowId={flowId} />;
}
