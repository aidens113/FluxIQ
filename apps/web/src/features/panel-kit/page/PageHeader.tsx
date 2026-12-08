"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import "../panel-kit.css";

export type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** The page's actions, right of the title; at most one primary button. */
  actions?: ReactNode;
  /** A way back to the list this page belongs to. */
  back?: { href: string; label: string };
};

/** The top of every panel page: an optional way back, the one `h1`, a line saying what the page is for, and its actions. */
export function PageHeader(props: PageHeaderProps) {
  return (
    <header className="kit-page-header">
      {props.back ? <Link className="kit-page-back" href={props.back.href}><span aria-hidden="true">← </span>{props.back.label}</Link> : null}
      <div className="kit-page-title-row">
        <h1 className="kit-page-title">{props.title}</h1>
        {props.actions ? <div className="kit-page-actions">{props.actions}</div> : null}
      </div>
      {props.description ? <p className="kit-page-description">{props.description}</p> : null}
    </header>
  );
}
