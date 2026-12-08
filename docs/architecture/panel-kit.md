# Panel Page Kit

Every panel page is built from one kit, so the panel reads as one product: the same header, the same
sections, the same loading, error and empty states, the same buttons, status chips, forms and dialogs.
It lives in `apps/web/src/features/panel-kit/`; pages import from that barrel only. Colours and fonts come
from the brand tokens ([UI Theme](ui-theme.md)); the kit adds no tokens.

## A page

```tsx
import { DataTable, LinkButton, PageLayout, PageSection, ResourceView, StatusChip, useResource } from "../panel-kit";

export function ReportsPage() {
  const reports = useResource(loadReports);
  return (
    <PageLayout title="Reports" description="Every report your Flows made." actions={<LinkButton href="/reports/new" variant="primary">New report</LinkButton>}>
      <PageSection title="This week">
        <ResourceView
          resource={reports}
          loadingLabel="Loading reports"
          errorTitle="Could not read your reports"
          errorMessage="Check that the engine is running, then try again."
          isEmpty={(rows) => rows.length === 0}
          empty={{ title: "No reports yet", description: "When a Flow makes a report, it shows up here." }}
        >
          {(rows) => <DataTable label="Reports" columns={["Name", "Status"]} rowKeys={rows.map((row) => row.id)}
            rows={rows.map((row) => [row.name, <StatusChip tone={row.ok ? "ok" : "danger"} label={row.ok ? "Done" : "Failed"} />])} />}
        </ResourceView>
      </PageSection>
    </PageLayout>
  );
}
```

`loadReports` here is the page's own loader, a `(signal) => Promise<rows>`.

## The pieces

| Need | Use |
| --- | --- |
| The page | `PageLayout` (`title`, `description?`, `actions?`, `back?: { href, label }`): the one `h1` |
| A header without the body | `PageHeader`, same props |
| A titled block | `PageSection` (`title`, `description?`, `actions?`, `busy?`): an `h2` card |
| Any async content | `ResourceView` over a `Resource` from `useResource` |
| Loading, failed, nothing yet | `SkeletonRows`, `LoadingState`, `ErrorState` (`onRetry?`), `EmptyState` (`action?`) |
| A message in place | `InlineNotice` (`tone`: info, success, warning, error) |
| A table | `DataTable` (`label`, `columns`, `rows`, `rowKeys`, `empty`) |
| A status | `StatusChip` (`tone`: ok, active, waiting, warn, danger, neutral; `label` in words) |
| A cloud browser's status | `CloudBrowserBadge` (`status`: starting, ready, running, needs-you, stopped, problem) |
| Buttons | `Button`, `LinkButton` (a link that looks like a button), `IconButton`; `variant`: primary, secondary, danger, ghost |
| Run a Flow in the cloud | `RunInCloudLink` (`projectId`, `flowId`), `cloudRunHref`, `useCloudBrowsersAvailable` |
| Watch a cloud browser | `WatchLiveLink` (`environmentId`), `cloudBrowserHref`: `/cloud/browsers/<id>` |
| Link to the Data page | `dataHref({ projectId?, flowId?, runId? })`: `/data?project=&flow=&run=` |
| Forms | `Field` (`label`, `hint`, `error`, `required`) around one control; `Combobox`, `Segmented` |
| Dialogs | `Modal`; `AlertDialog` to confirm, `danger` when it deletes |

## Rules

- One `PageLayout` per page, and at most one primary button in view.
- Every async section goes through `ResourceView`: placeholder rows, a plain error with Try again, an empty
  state that names the next step.
- One vocabulary, panel and extension alike: "cloud browser" (never environment, runner or VM), "Run in
  cloud", "Data", "Export", "API access". Sentence case, no em dashes, written for the person.
- Cloud entry points show only when discovery's `cloudEnvironments` is true (`RunInCloudLink` checks it).
- No feature-prefixed copies of the kit's styles (`foo-empty`, `foo-note`, `foo-title`). A page's own CSS
  lays out its own content; colours come from tokens only (`src/tests/panel-tokens.test.ts` enforces it).
- Missing a piece? Ask panel-product to add it to the kit rather than styling a variant.
