"use client";

import type { ReactNode } from "react";
import { PageLayout } from "../../panel-kit";
import { PublishPanelPage } from "../../panel-shell";
import "../security.css";
import { SecurityTabs } from "./SecurityTabs";
import type { SecurityTabId } from "./security-tabs";

/** One place under API and access: the page header, the tab bar with this tab marked, and the tab's content. */
export function SecurityTabPage(props: { active: SecurityTabId; children: ReactNode }) {
  return (
    <div className="security">
      <PublishPanelPage page="security" selection={{}} />
      <PageLayout title="API and access" description="Who and what can use your FluxIQ: your sign-in, connected browsers and apps, people and what they did.">
        <SecurityTabs active={props.active} />
        {props.children}
      </PageLayout>
    </div>
  );
}
