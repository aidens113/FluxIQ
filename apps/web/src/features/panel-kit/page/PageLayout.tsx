"use client";

import type { ReactNode } from "react";
import { PageHeader, type PageHeaderProps } from "./PageHeader";
import "../panel-kit.css";

/** A whole panel page: the header, then the page's sections in one column. */
export function PageLayout(props: PageHeaderProps & { children: ReactNode }) {
  const { children, ...header } = props;
  return (
    <div className="kit-page">
      <PageHeader {...header} />
      <div className="kit-page-body">{children}</div>
    </div>
  );
}
