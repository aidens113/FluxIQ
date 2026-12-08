import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CloudBrowserBadge, CLOUD_BROWSER_STATUS_WORDS, cloudBrowserHref, cloudRunHref, WatchLiveLink } from "../cloud";
import { LinkButton } from "../controls";
import { dataHref } from "../data-link";
import { PageLayout, PageSection } from "../page";
import { ErrorState, ResourceView } from "../state";
import { StatusChip } from "../status";

describe("cloudRunHref", () => {
  it("links to the one cloud launch page, with the project and Flow when known", () => {
    expect(cloudRunHref()).toBe("/cloud/run");
    expect(cloudRunHref({ projectId: "p 1", flowId: "f/2" })).toBe("/cloud/run?project=p+1&flow=f%2F2");
    expect(cloudRunHref({ flowId: "f2" })).toBe("/cloud/run?flow=f2");
  });
});

describe("page pieces", () => {
  it("gives a page one h1, its description, actions and a way back", () => {
    const html = renderToStaticMarkup(<PageLayout title="Runs" description="What ran" actions={<button>New</button>} back={{ href: "/", label: "Overview" }}><p>body</p></PageLayout>);
    expect(html.match(/<h1\b/gu)).toHaveLength(1);
    expect(html).toContain("What ran");
    expect(html).toContain('href="/"');
    expect(html).toContain("<p>body</p>");
  });

  it("labels a section by its h2", () => {
    const html = renderToStaticMarkup(<PageSection title="Keys">x</PageSection>);
    const id = html.match(/aria-labelledby="([^"]+)"/u)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<h2 id="${id}">Keys</h2>`);
    expect(html).not.toContain("aria-busy");
    expect(renderToStaticMarkup(<PageSection title="Keys" busy>x</PageSection>)).toContain('aria-busy="true"');
  });
});

describe("states", () => {
  const base = { loadingLabel: "Loading runs", errorTitle: "Could not read your runs", errorMessage: "Check the engine, then try again." };

  it("shows placeholder rows while loading", () => {
    const html = renderToStaticMarkup(<ResourceView resource={{ state: "loading" }} {...base}>{() => "rows"}</ResourceView>);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading runs");
  });

  it("shows the error with Try again when it can retry", () => {
    const html = renderToStaticMarkup(<ResourceView resource={{ state: "error", retry: () => undefined }} {...base}>{() => "rows"}</ResourceView>);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not read your runs");
    expect(html).toContain("Try again");
  });

  it("shows the empty state, then the content", () => {
    const empty = { title: "No runs yet", description: "Runs show up here." };
    const none = renderToStaticMarkup(<ResourceView resource={{ state: "ready", data: [] as string[] }} {...base} isEmpty={(rows) => rows.length === 0} empty={empty}>{(rows) => rows.join(",")}</ResourceView>);
    expect(none).toContain("No runs yet");
    const some = renderToStaticMarkup(<ResourceView resource={{ state: "ready", data: ["a", "b"], stale: true }} {...base} isEmpty={(rows) => rows.length === 0} empty={empty}>{(rows) => rows.join(",")}</ResourceView>);
    expect(some).toContain("a,b");
    expect(some).toContain("out of date");
  });

  it("an error without a retry has no button", () => {
    expect(renderToStaticMarkup(<ErrorState title="T" message="M" />)).not.toContain("<button");
  });
});

describe("status", () => {
  it("words a status and never relies on colour alone", () => {
    const html = renderToStaticMarkup(<StatusChip tone="danger" label="Failed" />);
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain("Failed");
  });

  it("words every cloud browser state the same way", () => {
    for (const status of Object.keys(CLOUD_BROWSER_STATUS_WORDS) as (keyof typeof CLOUD_BROWSER_STATUS_WORDS)[]) {
      const html = renderToStaticMarkup(<CloudBrowserBadge status={status} />);
      expect(html).toContain(CLOUD_BROWSER_STATUS_WORDS[status].label);
      expect(html).toContain("Cloud browser: ");
    }
  });

  it("a link button carries the button classes", () => {
    expect(renderToStaticMarkup(<LinkButton href="/x" variant="primary">Go</LinkButton>)).toContain('class="button button-primary"');
  });
});

describe("live view", () => {
  it("links a cloud browser's live view", () => {
    expect(cloudBrowserHref("env 1")).toBe("/cloud/browsers/env%201");
    expect(renderToStaticMarkup(<WatchLiveLink environmentId="e1" />)).toContain('href="/cloud/browsers/e1"');
  });
});

describe("dataHref", () => {
  it("links the Data page with what is known", () => {
    expect(dataHref()).toBe("/data");
    expect(dataHref({ projectId: "p", flowId: "f", runId: "r" })).toBe("/data?project=p&flow=f&run=r");
    expect(dataHref({ runId: "r" })).toBe("/data?run=r");
  });
});
