"use client";

import type { ReactNode } from "react";
import { PageLayout } from "../../panel-kit";
import { PublishPanelPage } from "../../panel-shell";
import "../security.css";

/** A page under API and access: a way back, its name, one sentence of what it is for, and the page itself. */
export function SecuritySubPage(props: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="security">
      <PublishPanelPage page="security" selection={{}} />
      <PageLayout title={props.title} description={props.note} back={{ href: "/security", label: "API and access" }}>
        {props.children}
      </PageLayout>
    </div>
  );
}
