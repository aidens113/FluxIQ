"use client";

import { useState } from "react";
import { InlineNotice } from "../feedback";
import { CodeViewer } from "./CodeViewer";

type JsonPreview = { text: string; truncated: boolean };
type PreviewLimits = { items: number; depth: number; text: number; children: number };

/** What a first look draws; the person can ask for everything (t1131 finding 16). */
const PREVIEW_LIMITS: PreviewLimits = { items: 600, depth: 10, text: 2_000, children: 150 };
const WHOLE_VALUE: PreviewLimits = { items: Number.POSITIVE_INFINITY, depth: Number.POSITIVE_INFINITY, text: Number.POSITIVE_INFINITY, children: Number.POSITIVE_INFINITY };

function boundedJsonPreview(value: unknown, limits: PreviewLimits): JsonPreview {
  const seen = new WeakSet<object>();
  let itemCount = 0;
  let truncated = false;
  function visit(current: unknown, depth: number): unknown {
    itemCount += 1;
    if (itemCount > limits.items || depth > limits.depth) {
      truncated = true;
      return "[Preview truncated]";
    }
    if (typeof current === "bigint") return current.toString();
    if (typeof current === "function") return "[Function]";
    if (typeof current === "undefined") return "[Undefined]";
    if (!current || typeof current !== "object") {
      if (typeof current === "string" && current.length > limits.text) {
        truncated = true;
        return `${current.slice(0, limits.text)}...[truncated]`;
      }
      return current;
    }
    if (seen.has(current)) return "[Circular]";
    seen.add(current);
    if (Array.isArray(current)) {
      const limit = Math.min(current.length, limits.children);
      if (limit < current.length) truncated = true;
      const values = current.slice(0, limit).map((item) => visit(item, depth + 1));
      if (limit < current.length) values.push("[Preview truncated: " + (current.length - limit) + " more items]");
      return values;
    }
    const entries = Object.entries(current as Record<string, unknown>);
    const limit = Math.min(entries.length, limits.children);
    if (limit < entries.length) truncated = true;
    const objectPreview = Object.fromEntries(entries.slice(0, limit).map(([key, item]) => [key, visit(item, depth + 1)]));
    if (limit < entries.length) objectPreview.__preview__ = "[Preview truncated: " + (entries.length - limit) + " more properties]";
    return objectPreview;
  }
  return { text: JSON.stringify(visit(value, 0), null, 2), truncated };
}

export function JsonViewer(props: { label: string; value: unknown; defaultOpen?: boolean; filename?: string }) {
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  const [everything, setEverything] = useState(false);
  const preview = open ? boundedJsonPreview(props.value, everything ? WHOLE_VALUE : PREVIEW_LIMITS) : null;
  return (
    <details className="json-viewer" onToggle={(event) => setOpen(event.currentTarget.open)} open={open}>
      <summary><span>{props.label}</span><small>{open ? "Hide details" : "View details"}</small></summary>
      {preview ? <>
        {preview.truncated ? <><InlineNotice message="This preview is bounded for browser performance. Show everything to read the rest." tone="info" /><button className="button" onClick={() => setEverything(true)} type="button">Show everything</button></> : null}
        <CodeViewer code={preview.text} {...(props.filename ? { filename: props.filename } : {})} label={props.label} language="json" />
      </> : null}
    </details>
  );
}
