"use client";

import { useId, type ReactNode } from "react";
import "../panel-kit.css";

/** One titled block of a page (an `h2` card): a table, a form, a list. `busy` marks it while its content loads. */
export function PageSection(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; busy?: boolean; children: ReactNode }) {
  const headingId = `kit-section-${useId().replace(/:/g, "")}`;
  return (
    <section className="kit-section" aria-labelledby={headingId} {...(props.busy ? { "aria-busy": true } : {})}>
      <div className="kit-section-head">
        <div className="kit-section-heading">
          <h2 id={headingId}>{props.title}</h2>
          {props.description ? <p>{props.description}</p> : null}
        </div>
        {props.actions ? <div className="kit-section-actions">{props.actions}</div> : null}
      </div>
      <div className="kit-section-body">{props.children}</div>
    </section>
  );
}
