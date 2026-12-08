"use client";

import "../panel-kit.css";

/** Placeholder rows in the shape of a list while it loads. */
export function SkeletonRows(props: { rows?: number; label?: string }) {
  const rows = Array.from({ length: props.rows ?? 3 }, (_, index) => index);
  return (
    <div className="kit-skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="visually-hidden">{props.label ?? "Loading"}</span>
      {rows.map((row) => (
        <div className="kit-skeleton-row" key={row} aria-hidden>
          <span className="kit-skeleton-line" data-size="wide" />
          <span className="kit-skeleton-line" data-size="narrow" />
        </div>
      ))}
    </div>
  );
}
