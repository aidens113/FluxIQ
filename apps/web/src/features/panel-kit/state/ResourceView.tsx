"use client";

import type { ReactNode } from "react";
import { EmptyState } from "../../programs/components";
import type { Resource } from "../../home/data";
import { ErrorState } from "./ErrorState";
import { SkeletonRows } from "./SkeletonRows";

/**
 * One async section, the same way on every page: placeholder rows while it loads, a plain error with
 * Try again when it cannot be read, the empty state with its next step, or the content. Data that went
 * stale on a refresh stays shown with a note.
 */
export function ResourceView<T>(props: {
  resource: Resource<T>;
  loadingLabel: string;
  errorTitle: string;
  errorMessage: string;
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; description: string; action?: ReactNode };
  children: (data: T) => ReactNode;
}) {
  const { resource } = props;
  if (resource.state === "loading") return <SkeletonRows label={props.loadingLabel} />;
  if (resource.state === "error") return <ErrorState title={props.errorTitle} message={props.errorMessage} {...(resource.retry ? { onRetry: resource.retry } : {})} />;
  if (props.empty && props.isEmpty?.(resource.data)) return <EmptyState title={props.empty.title} description={props.empty.description} action={props.empty.action} />;
  return (
    <>
      {resource.stale ? <p className="kit-stale" role="status">This may be out of date: the last refresh failed.</p> : null}
      {props.children(resource.data)}
    </>
  );
}
