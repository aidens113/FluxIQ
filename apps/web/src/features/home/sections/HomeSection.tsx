import type { ReactNode } from "react";
import { ResourceView } from "../../panel-kit";
import type { Resource } from "../data";

export type HomeSectionProps<T> = {
  /** Used for the heading's id, so the region is named by it. */
  id: string;
  title: string;
  resource: Resource<T>;
  /** Plain words for when the section could not be read, such as "Could not read your runs". */
  errorTitle: string;
  /** What to do about it; the default suits a section read from the engine. */
  errorMessage?: string;
  /** The empty state's title and next step, such as "No runs yet". Without it the section is never empty. */
  empty?: { title: string; description: string };
  isEmpty?: (data: T) => boolean;
  render: (data: T) => ReactNode;
  /** A link or button at the top right of the section, such as "All runs". */
  action?: ReactNode;
};

/**
 * One section of Home: a named region that loads on its own and says in plain words when it is empty or could not be
 * read. The region keeps its own frame so it can say it is busy; the states inside are the page kit's.
 */
export function HomeSection<T>(props: HomeSectionProps<T>) {
  const headingId = `home-${props.id}-heading`;
  return (
    <section className="home-section" aria-labelledby={headingId} aria-busy={props.resource.state === "loading"}>
      <div className="home-section-head">
        <h2 id={headingId}>{props.title}</h2>
        {props.action}
      </div>
      <ResourceView
        resource={props.resource}
        loadingLabel="Loading"
        errorTitle={props.errorTitle}
        errorMessage={props.errorMessage ?? "Check that the engine is running, then try again."}
        {...(props.empty && props.isEmpty ? { empty: props.empty, isEmpty: props.isEmpty } : {})}
      >
        {props.render}
      </ResourceView>
    </section>
  );
}
