# Billing

Billing exists only on a FluxIQ Cloud server (`service`). A self-hosted server and a local panel make no billing
call: their billing routes, `/plans` and `/billing` answer 404. Customers keep their own model keys, so FluxIQ never
bills model use; it shows it, and lets a company limit it. Prices live in the cloud config
([cloud-platform.md](cloud-platform.md), "Prices Are Configuration").

Core owns the logic in `packages/fluxiq/src/platform/commerce/`; the panel composes it in
`apps/web/src/server/commerce/compose-commerce.ts`.

## The payment provider

`PaymentProvider` (`commerce/billing/types.ts`) is the only way to the provider: checkout, expiring a checkout (which
names the subscription when the checkout had already completed), the customer portal, verified webhooks, reading a
subscription, cancelling and closing. Stripe is the production adapter (`server/commerce/stripe/`, tested against
`stripe-mock`); a fake that keeps its state on disk serves local rehearsals and refuses any origin that is not on this
machine. Keys are read from secret files and never committed.

## Entitlement states

The provider's word is never the authority at run time. Each verified event is stored once (a duplicate delivery is
recorded as a duplicate), then the subscription's current state is fetched from the provider and written as the next
ledger version, so a late or out-of-order event can only confirm or be stale. A timer reconciles every subscription
whose verification is due, and every checkout left open past its expiry. `subscriptionBillingState` decides what a
subscription means at an instant; entitlement and admission both read it.

| State | New cloud browsers | Running work and data |
| --- | --- | --- |
| `none`, `checkout-pending` | Refused | Browsing, local use, account access |
| `active` | Within the grants' quantities | Normal |
| `past-due` | Until the configured grace ends | Kept; the billing owner is told |
| `suspended` | Refused | Read, stop and export kept |
| `cancel-at-period-end` | Until the paid period ends | Normal until then |
| `ended` | Refused | Kept until the retention date, then removed by the reconciler |
| `restricted` | Refused at once | Running work is not stopped; operator audit |

`restricted` also comes from an operator restriction for security or abuse (`restrictAccount`, `liftRestriction`),
stored in the ledger with who, why and when, never deleted. No state stops a running task.

## Counting

Cloud browsers are counted against counted grants by `CommerceHoldings`. `SQLiteCommerceHoldings`
(`commerce/holdings/`) claims inside one SQLite write transaction, so two processes cannot both take the last cloud
browser, and keeps unsettled claims across a restart. Seats: `getSeatAllowance(accountId)` returns `{ limit, used }`
(`server/commerce/seats/`), where `limit` is the in-force seat grants' quantity and `used` the people in the
account's organisation workspaces; `organisationEntitled(accountId)` is `limit > 0`.

## Metering and invoices

Usage events are append-only (`commerce/metering/`), each with a unique id, account, workspace, cloud browser when
there is one, meter, unit, quantity, interval and price version. Running time of a cloud browser is metered from its
state transitions: an interval opens on a running transition and closes on the next stop, and its id is the opening
transition's, so a retried start or stop never counts twice. Each interval records the compute pool and its owner:
FluxIQ's own pools are chargeable; a workspace's enrolled hosts or own cloud account are recorded and never charged.
Data stored is metered in byte-milliseconds from cloud-data's count. Billing itself is per cloud browser held
(the subscription), running or not; metered time is for cost reports.

Invoices come from the provider (`CommerceInvoiceService`, `commerce/invoices/`) for the account's own customers only;
a paid or void invoice is kept unchanged once seen. The customer portal is the provider's.

## Model cost and spending limits

The usage page shows the estimated model cost of the workspace per project, Flow and run, and by team
(`server/commerce/usage/`). A company model key can carry a monthly (UTC) spending limit per team or per person
(`commerce/spending/`); the tightest limit that applies decides, a reservation is taken in one write transaction so
two calls cannot both pass the last allowance, and the actual figure settles it. Every limit change is audited.

## Routes

| Route | Action |
| --- | --- |
| `GET /api/platform/v1/commerce/checkout`, `/billing`, `/invoices`, `/usage` | `commerce:ViewInvoices` |
| `POST /api/platform/v1/commerce/checkout`, `/portal` | `commerce:ManageBilling` |
| `GET`, `PUT`, `DELETE /api/platform/v1/commerce/spending` | `commerce:SetSpendingLimit` |
| `POST /api/platform/v1/commerce/webhook` | the provider's signature |

A plan choice can be embedded in another page with a `returnTo` path (same origin only); checkout success and cancel
bring the person back there.

## Still being wired (2026-12-07)

- The panel's cloud browser holdings still use the per-process counter in `server/environments/holdings`; switching it
  to `SQLiteCommerceHoldings` is one change there.
- Until the environment controller publishes timestamped transitions, metering derives them from the environment
  records it polls, stamped with the time it saw each change.
- Spending limits are stored and decided, but no model call asks them yet; the call admission must pass the key and
  the acting person.
- Pool placement and data stored are injected when fleet's `environmentPlacement` and cloud-data's
  `getWorkspaceDataBytes` land; until then intervals record an unknown pool and are not charged, and no data stored
  is metered.
