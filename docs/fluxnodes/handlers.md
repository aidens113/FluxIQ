# Handlers

Sometimes a run reaches a moment only a person can get past. A handler is your own code that FluxIQ offers that moment
to, while the person is asked as well. You register a handler, FluxIQ tells it what is needed, and it answers.

## What a person-needed moment is

FluxIQ calls the moment a **need**. There are three kinds:

| Kind | What it is |
| --- | --- |
| `person_check` | A check only a person can pass, such as a robot check the run met. |
| `permission` | A permission question: the run wants to do something that needs a yes. |
| `sign_in` | A sign-in. Nothing raises this kind yet, so no handler is offered one today. The name is reserved. |

Every other question a run asks goes to the person alone.

Three things hold for every need:

- **The person is asked first, and can always answer.** A need always shows to the person as it does without
  handlers. The person is never a handler, is never listed in the `handlers` setting, and is always last in the order.
  Their answer wins at any moment, even while a handler is still working.
- **Handing a need off is a wait, never a failure.** A handler that has taken a need and does not answer by its
  deadline simply passes it on to the next handler, and finally to the person. Nothing here ends a run.
- **With no handlers, nothing changes.** A run with none registered behaves exactly as it did before handlers existed.

## Registering a handler

Handlers are the `handlers` setting, by id. Each entry says who to tell, which kinds of need to offer, and how long it
has.

```json
{
  "handlers": {
    "pager": {
      "use": "http",
      "kinds": ["person_check", "permission"],
      "url": "https://example.com/fluxiq/needs",
      "secretRef": "handlers.pager",
      "deadlineMs": 120000,
      "order": 10
    }
  }
}
```

| Field | What it is |
| --- | --- |
| id (the key) | A letter or digit, then letters, digits, `.`, `_` and `-`, at most 64 characters. `person` is refused, because the person is not a handler. It appears in records as `handler:<id>`. |
| `use` | `"http"`, the hand-off to your own endpoint described below. Or `"off"` to drop an entry a lower layer set. |
| `kinds` | The kinds of need to offer this handler: one to three of `person_check`, `sign_in`, `permission`, each once. |
| `url` | Where FluxIQ sends the need. `https` only, at most 2048 characters, with no user name or password in it. `http` is accepted only for `localhost`, `127.0.0.1` or `[::1]`, and only on a local engine. |
| `secretRef` | The name of a stored secret that signs the requests and checks your answers. Never the secret itself. At most 128 characters: letters, digits, `.`, `_`, `:` and `-`. |
| `deadlineMs` | How long this handler has before the need moves on. From 1000 (one second) to 604800000 (seven days). |
| `order` | Optional whole number from 0 to 1000000. A lower number goes first. |

### Where to set it

`handlers` is a behaviour setting, so it can be set at every one of the [seven layers](guides/settings.md#1-the-seven-layers):

| Layer | Where |
| --- | --- |
| Server | `"handlers"` inside `"settings"` in `fluxiq.settings.json`. |
| Workspace, project | The panel's settings. |
| Client | `FluxIQ.connect({ settings: { handlers } })`. |
| FluxNode | `defineFluxNode({ overrides: { handlers } })`. |
| Run | `fluxiq.run(node, inputs, { overrides: { handlers } })`. |

The setting merges by id, as `prompts` and `tools` do. A higher layer's entry for an id replaces a lower layer's entry
for that id whole, so fields never mix. `{ "use": "off" }` for an id drops the entry a lower layer set. Each run
records the handlers it used and the layer each came from.

A key that names a safety gate (such as `grant`) inside a handler entry is refused by name
(`overrides.safety_not_overridable`). See [safety](guides/safety.md).

### The order

A need is offered to handlers one at a time:

1. Entries from the `handlers` setting. The most specific layer goes first (run, then FluxNode, client, project,
   workspace, server). Within one layer, a lower `order` goes first, an entry with no `order` counts as 0, and ties go
   by id.
2. Handlers registered in the engine's own process (below), in the order they were registered.
3. The person, always last.

An entry no factory in the engine can build is recorded as `unavailable` and skipped.

### In-process handlers, for self-hosters

If you run the engine yourself, a module can register a handler in the engine's process instead of using HTTP. It takes
a handler object and a deadline:

```ts
import { automationStudioProcessNeedHandlers } from "fluxiq/automation";

const remove = automationStudioProcessNeedHandlers().register(
  {
    id: "my-solver",
    kinds: ["person_check"],
    async handle(need, context) {
      // need.text is the question; context.signal aborts when the turn ends early.
      return { outcome: "declined", reason: "not_for_me" };
    },
    cancel(needId, why) {
      // Stop any work on this need. `why` is "answered_elsewhere", "deadline" or "cancelled".
    }
  },
  { deadlineMs: 60_000 }
);
// remove() unregisters it.
```

- `handle(need, context)` answers a `person_check`. It returns a final answer (`{ outcome: "resolved" }` or
  `{ outcome: "declined", reason }`), or `{ outcome: "handed_off", untilMs, final }`, where `final` is a promise for its
  last word.
- `relay(need, context)` takes a `permission` question and may only pass it on. Its answer is never `resolved`.
- A method you leave out counts as declined `not_for_me`.
- The id and the deadline follow the same rules as a setting entry, and an id may be registered once.
- An entry in the `handlers` setting with the same id takes its place, `{ "use": "off" }` included.
- A hosted engine never loads tenant code, so on one this list is empty. Use `use: "http"` there.

## The rules a handler cannot change

- **A permission question is only relayed, never answered.** A handler is told the question so it can reach a person
  somewhere else, but only a person can say yes. If a handler answers `resolved` anyway, it is recorded as declined
  `refused_by_guard` and the question stays with the person. No grant is ever built from a handler's answer, and when a
  permission question is raised does not change.
- **A check still pauses at every humanness level.** A handler does not make a run skip, hurry or hide a check meant for
  a person.
- **FluxIQ ships no solver.** FluxIQ never solves a robot check itself. If you write a handler that does, it is your
  own code, and what it does is your responsibility under the terms of the place you run in.

## The HTTP hand-off

With `use: "http"`, FluxIQ sends each need to your endpoint as one HTTP request and waits for your answer.

### The request

FluxIQ sends `POST` to your `url` with a JSON body:

```json
{
  "apiVersion": 1,
  "handOffId": "ho_7f3a",
  "untilMs": 1767225600000,
  "need": {
    "needId": "ask_91",
    "kind": "person_check",
    "text": "A check that only a person can pass is showing. Please complete it.",
    "step": { "label": "Open the account page" },
    "where": "Sign-in page",
    "run": { "runId": "run_12", "fluxNodeRunId": "fnr_4" },
    "liveView": "https://example.com/live/run_12",
    "deadlineAtMs": 1767226200000,
    "permission": null
  },
  "callback": {
    "url": "https://engine.example.com/api/handlers/v1/hand-offs/ho_7f3a/outcome",
    "token": "a single-use secret for this hand-off"
  }
}
```

| Field | What it means |
| --- | --- |
| `apiVersion` | Always `1`. |
| `handOffId` | This hand-off. One for each need and handler. |
| `untilMs` | The time, in milliseconds since 1970, when this handler's turn ends (the handler's `deadlineMs` from now). |
| `need.needId` | The id of the question. |
| `need.kind` | `person_check` or `permission` (`sign_in` once something raises it). |
| `need.text` | The question as a person sees it. |
| `need.step.label` | The step that met the need, or `null`. |
| `need.where` | Where the run is, as the environment's client names it, or `null`. A place's name, never its content. |
| `need.run` | The run's ids, either of which may be `null`. |
| `need.liveView` | A link where a person can watch the run's environment live and act in it. A cloud run has one. `null` when the run has none. Send whoever takes the need there. |
| `need.deadlineAtMs` | When the person's own wait ends, or `null` when it has no clock. |
| `need.permission` | For a `permission` need only: `{ "sentence", "consequences" }`, the question's own sentence and the kinds of act it asks about. Otherwise `null`. |
| `callback` | Where and how to answer later (see below). |

**What leaves FluxIQ.** Only the fields above. FluxIQ copies each one by name, so nothing else a run holds can ride along.
**What never leaves.** What the environment shows, values a person or the run typed, tokens and keys, and the id of the
project.

Headers:

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `FluxIQ-Api-Version` | `1` |
| `Idempotency-Key` | The `handOffId`. It is the same on every retry of this hand-off, so you can recognise a repeat. |
| `FluxIQ-Signature` | `t=<unix seconds>,v1=<hex>`, where `<hex>` is the HMAC-SHA256 of `t + "." + body`, keyed with the secret that `secretRef` names. It is made again, with a fresh `t`, on every attempt. |

### Verifying the signature

Check every request before you trust it. Use the raw body exactly as it arrived, not a re-serialised copy, and refuse a
`t` more than five minutes from your clock.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyFluxIQRequest(secret, signatureHeader, rawBody, nowSeconds = Date.now() / 1000) {
  const parts = Object.fromEntries(signatureHeader.split(",").map((part) => part.split("=")));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest();
  const given = Buffer.from(parts.v1 ?? "", "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

### Your answer

Answer the request itself with JSON:

| Status | Body | What FluxIQ does |
| --- | --- | --- |
| `200` | `{ "outcome": "resolved", "note"?: "..." }` | The need is settled. For a `person_check`, the run goes on as if the person had done it, recorded as `handler:<id>`. |
| `200` or `202` | `{ "outcome": "handed_off", "untilMs"?: number }` | You have the need. FluxIQ waits until the earlier of your `untilMs` and the handler's deadline for your callback. |
| `200` | `{ "outcome": "declined", "reason"?: "not_for_me" \| "unavailable" \| "relayed", "note"?: "..." }` | The need goes to the next handler. `reason` defaults to `not_for_me`. Use `relayed` when you told a person elsewhere, who will still answer in FluxIQ. |
| any `4xx` | anything | Declined. The need goes on. Not retried. |
| `5xx`, or no answer | anything | Retried: the first attempt and three retries, after 1, 2 and 4 seconds, all inside the deadline. Then declined as `unavailable`. |

A `note` is at most 1000 characters. An answer FluxIQ cannot read is declined as `error`. A permission need can never be
`resolved`; use `declined`, with `relayed` when you passed it on.

FluxIQ never follows a redirect: any `3xx` is declined. Give the final address in `url`. It reads at most 64 KiB of
your answer.

### Answering later with the callback

When you answer `handed_off`, finish by calling back at the `callback.url` FluxIQ gave you, before `untilMs`:

```
POST <callback.url>
Authorization: Bearer <callback.token>
FluxIQ-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + body)>
Content-Type: application/json

{ "outcome": "resolved", "note": "Done." }
```

The path is always `/api/handlers/v1/hand-offs/{handOffId}/outcome`. The body is `{ "outcome": "resolved" }` or
`{ "outcome": "declined", "reason"?, "note"? }`, as in the answer above (`handed_off` is not accepted here). Sign it the
same way as the request, with the same secret. Both the token and the signature are required. The token works for one
hand-off only, and the signature must be within five minutes of the engine's clock. A callback needs no other login.

| Status | Meaning |
| --- | --- |
| `200` `{ "status": "settled" }` | Your answer is recorded. |
| `200` `{ "status": "already_settled" }` | You already sent this same answer. Safe to repeat. |
| `409` | You already settled this hand-off with a different answer. |
| `410` | The hand-off is no longer open: the time ran out, the person (or another handler) answered first, the run ended, or the engine restarted. Stop working on it. |
| `401` | The token or the signature is missing or wrong. |
| `400` | The body is not a valid answer, or says `resolved` to a permission need. |
| `404`, `405`, `413` | Not the callback path, not `POST`, or a body over 16 KiB. |

If your deadline passes with no callback, the hand-off is declined with reason `deadline` and the need goes on to the
next handler. Nothing fails.

### Where FluxIQ will send a request

FluxIQ checks the address before it connects, and connects to the exact address it checked.

- It is `https` only. `http` is accepted for `localhost`, `127.0.0.1` and `[::1]` on a local engine only.
- On a hosted engine, an address that resolves to anything but a public address is refused: loopback, private ranges,
  link-local (cloud metadata included), shared (carrier-grade) ranges, multicast, unspecified and reserved addresses,
  and IPv6 forms of these.
- A refused address is a declined hand-off with a reason, not a failed run.

## What gets recorded

The step log gets one `need` record for each need once it is settled:

```json
{
  "needKind": "person_check",
  "needId": "ask_91",
  "handlers": [{ "id": "pager", "level": "client", "outcome": "handed_off", "reason": null, "ms": 41200 }],
  "resolvedBy": "handler:pager",
  "status": "answered"
}
```

- `handlers` has one entry for each handler tried, in order: its id, the layer it came from, how its turn ended
  (`resolved`, `handed_off`, `declined`, and so on), the reason it gave when it declined, and how long it took.
- `resolvedBy` is `handler:<id>`, `person`, or `null` when nobody answered.
- `status` is `answered`, `expired`, `cancelled`, `unreachable` or `not_waited`.
- The record never holds the question's text, a note, the permission sentence, a link, or anything the environment showed.

When a handler settles a need, the answer carries the actor id `handler:<id>`, so you can tell it from a person's.
