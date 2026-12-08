"use client";

import { useState } from "react";
import { EmptyState, InlineNotice, PageLayout, ResourceView, useResource } from "../../../../../features/panel-kit";
import { AddHostModal } from "./AddHostModal";
import { CloudAccountsSection } from "./CloudAccountsSection";
import { DemandNotice } from "./DemandNotice";
import { HostsSection } from "./HostsSection";
import { loadCompute } from "./load-compute";
import { PoolsSection } from "./PoolsSection";
import "./compute-page.css";

/** Settings, Compute: the machines that run cloud browsers, the pools they belong to, and the cloud accounts that can make more. */
export function ComputePage() {
  const compute = useResource(loadCompute);
  const [adding, setAdding] = useState(false);
  const reload = () => { if (compute.state === "ready") void compute.retry?.(); };
  return (
    <PageLayout title="Compute" description="Cloud browsers run on compute hosts. Add your own machines, or let FluxIQ make them in your cloud account." back={{ href: "/settings", label: "Settings" }}>
      <ResourceView
        resource={compute}
        loadingLabel="Loading compute hosts"
        errorTitle="Could not read your compute hosts"
        errorMessage="Check that the server is running, then try again."
      >
        {(snapshot) => snapshot === null ? (
          <EmptyState title="This server runs cloud browsers on its own machine" description="Compute hosts are not set up here. A server that runs them on several machines is started with the compute driver; ask the person who runs this server." />
        ) : (
          <>
            <DemandNotice demand={snapshot.demand} />
            {snapshot.hosts.some((host) => host.suspectReason !== null) ? <InlineNotice tone="warning" title="A host must join again" message="A host that looks copied or out of step is held back. Open it to see why, remove it, and add it again with a new token." /> : null}
            <HostsSection hosts={snapshot.hosts} nowMs={snapshot.nowMs} onChanged={reload} onAdd={() => setAdding(true)} />
            <PoolsSection pools={snapshot.pools} hosts={snapshot.hosts} accounts={snapshot.accounts} onChanged={reload} />
            <CloudAccountsSection accounts={snapshot.accounts} onChanged={reload} />
            {adding ? <AddHostModal pools={snapshot.pools} onClose={() => setAdding(false)} onChanged={reload} /> : null}
          </>
        )}
      </ResourceView>
    </PageLayout>
  );
}
