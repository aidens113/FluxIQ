import type { ReactNode } from "react";
import type { Resource } from "../../home/data";
import { ErrorState, InlineNotice, SkeletonRows } from "../../panel-kit";
import type { Guarded } from "../model";

/** One section's loading, error and "no access" states; `children` draws the data. A section never fails the page. */
export function SectionBody<T>(props: { resource: Resource<Guarded<T>>; noun: string; children: (data: T) => ReactNode }) {
  const { resource, noun } = props;
  if (resource.state === "loading") return <SkeletonRows label={`Loading ${noun}`} />;
  if (resource.state === "error") return <ErrorState title={`Could not read ${noun}`} message="Check that the engine is running, then reload." />;
  if (resource.data.state === "denied") return <InlineNotice tone="info" message="You do not have access to this." />;
  return <>{props.children(resource.data.data)}</>;
}
