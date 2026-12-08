"use client";

import type { StatusTone } from "./status-tone";
import "../panel-kit.css";

/** A status in plain words with a coloured dot; the colour never carries the meaning alone. */
export function StatusChip(props: { tone: StatusTone; label: string; title?: string }) {
  return (
    <span className="kit-chip" data-tone={props.tone} {...(props.title ? { title: props.title } : {})}>
      <span className="kit-chip-dot" aria-hidden />
      <span>{props.label}</span>
    </span>
  );
}
