/**
 * The bounds on every activity event (D4 of the live activity plan): string
 * lengths match what `ClientGatewayActivity` promises its readers, and
 * `recent` is how many events one project's snapshot keeps. A live status
 * (`ClientGatewayActivityStatus`, t1099) holds its `text` to `statusText`
 * characters and its `seconds` to `statusSeconds`.
 */
export const AUTOMATION_STUDIO_ACTIVITY_LIMITS = { label: 160, title: 160, text: 1_000, recent: 60, statusText: 120, statusSeconds: 600 } as const;
