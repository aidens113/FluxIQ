# @fluxiq/ui-components

FluxIQ's chat as plain TypeScript DOM and CSS, with no UI framework. The chat is a wrapper over FluxNode runs, and
every client mounts the same widget, so the chat is updated here and nowhere else.

```sh
npm install @fluxiq/ui-components @fluxiq/sdk
```

## The chat is a wrapper over FluxNode runs

Work the chat starts is a FluxNode run, the same run any FluxNode caller makes. The chat follows it, draws it and
controls it. It never starts or runs work itself, and it has no other door into FluxIQ.

The package has no fetch and no SDK dependency. A client passes its connected SDK client (`@fluxiq/sdk/client`'s
`FluxIQ`) to `fluxNodeRunPortOverSdk`, which is the one way the package reaches the FluxNode API. The result is the
transport's `fluxNodes` port.

```ts
import { createChatWidget, fluxNodeRunPortOverSdk, type ChatResult, type ChatTransport } from "@fluxiq/ui-components";
import { FluxIQ } from "@fluxiq/sdk/client";
import "@fluxiq/ui-components/styles/tokens.css";
import "@fluxiq/ui-components/styles/chat.css";

const unsupported = <T>(): Promise<ChatResult<T>> => Promise.resolve({ ok: false, sentence: "Not available here.", unsupported: true });

export async function mountChat(container: HTMLElement) {
  const fluxiq = await FluxIQ.connect({ url: location.origin, credential: { kind: "panel-session" } });
  const transport: ChatTransport = {
    // The conversation, activity and run ports are the client's own adapters. Answer `unsupported` where a client has none.
    conversation: { listThreads: unsupported, readThread: unsupported, send: unsupported, answer: unsupported },
    activity: { read: unsupported, subscribe: () => () => undefined },
    runs: { stop: unsupported, takeOver: unsupported, handBack: unsupported },
    fluxNodes: fluxNodeRunPortOverSdk(fluxiq)
  };
  const chat = createChatWidget(transport);
  container.append(chat.element);
  chat.render({ connected: true, ownerKey: "me", recording: false });
  chat.setActive(true);
  return chat;
}
```

**What the chat does with a run.**
- A turn whose answer carries `run: { runId, name }` (the value `conversation.send` returns) is followed through
  `fluxNodes.events(runId)`. Its events become the activity rows the chat draws (`fluxNodeActivities`), so step
  messages, cards and the work header render as for any other work.
- A `person_needed` event shows a question in the dock above the status line (Continue and Not now, or Allow and
  Don't allow to confirm something). The answer goes to `fluxNodes.answer`.
- Stop goes to `fluxNodes.stop(runId)`. Take over and Hand back go to `fluxNodes.control`.
- The ending is an answer turn (`fluxNodeOutcome`): rows, the verdict, what it cost, and the offline check. A run that
  achieved with no confirmed verdict is shown as found and not confirmed. A wait shows the run's own words
  (`waitingFor`) and Carry on. Run again starts the FluxNode by name (`start({ name })`). Carry on starts from the run's
  resume handle, with the budget to add (`start({ resumeHandle, addBudgetUsd })`).
- A run that names `secretInputsNeeded` (the engine restarted, and never keeps a secret) shows one masked field per input
  in place of every other way to carry it on, and one button that sends them once (`start({ resumeHandle,
  secretInputs })`). The fields are emptied as they are sent and as the chat leaves the screen. Nothing the chat draws,
  stores or tells holds what was typed, and a client's port must hold it nowhere either. A refusal says what Core found
  wrong and leaves the fields empty. The form is `createSecretInputsForm`, with `styles/secret-inputs.css`, for a screen
  of your own.
- Without `fluxNodes` nothing is followed and every press goes to the client's own ports.

**Following a run a screen started.** Screens beside the chat (an automations list, a tasks screen) start FluxNode
runs of their own. `chat.followRun(runId, { name })` hands such a run to the chat: its steps, question, Stop, Take
over and answer turn show in the thread on screen, and Run again uses `name`. It needs the `fluxNodes` port.

**Live and offline.** While the offline engine runs the Flow against its saved recordings (an `offline` event started
and not yet ended), `follower.mode()` and `fluxNodeMode(events)` answer `"offline"`. Otherwise they answer `"live"`.
The offline engine acts on nothing and calls no model. A client decides how each mode looks.

## The ports a client supplies

The chat reaches the world only through ports (`src/chat/ports/`). `ChatTransport` holds:

| Port | Does | Required |
| --- | --- | --- |
| `conversation` | Reads and sends a thread, answers a question, and optionally lists, creates, renames and deletes threads. | yes |
| `activity` | Reads the live activity and hears each new state. | yes |
| `runs` | Stop, Take over and Hand back for work the chat does not follow as a FluxNode run. | yes |
| `fluxNodes` | Follows and controls FluxNode runs (above). | no |
| `results`, `taskSettings`, `recordings`, `models`, `modelKeys`, `changes` | The answer turn, a task's humanness, attachments, key readiness, the key card and a change feed. | no |

Every port beyond the first three is optional, and without it the chat does not offer that feature. Keys, settings
and projects are owned by the panel; a client's chat shows the work. `ChatWidgetOptions` carries what only the host
can do, all optional:

- `threads`: a conversation list of every thread, the unanswered count and the chat's name (needs
  `conversation.listAllThreads`). See "Conversation list" below.
- `asks`: how a pending question is worded, and a confirm dialog before an answer with a lasting effect.
- `attachments`: what a turn carries beside its words, drawn by the host's renderers.
- `welcome`, `fallback`, `history`, `turnMeta`, `pendingBanner` and `composer`: the words of the empty chat and its
  fallback, how many turns are kept, who said each turn and when, the banner over a question nobody answered, and the
  composer's limit, hint and whether a draft is kept in `localStorage`.

`createChatWindow(widget, options)` puts a mounted chat in a window with a launcher that is always on screen, a badge
when a question waits, and Escape to close. It collapses without unmounting, so the count keeps reading
(`setBackground`).

The package imports no Node built-in and no host's own API. Chat rendering, stream models and styles change
here and nowhere else.

## Conversation list

With `threads` set and `conversation.listAllThreads` present, the chat shows every thread the person can see, the one
waiting on them first, then the newest. It has a search box, one row per chat (its name, when it last moved, and
"Waiting on you" when a question waits), keyboard movement between rows, and "Show older chats" when more exist.

Three optional `ChatConversationPort` methods add controls (`newThread`, `renameThread`, `deleteThread`). Each control
shows only when its method is present. Delete asks in place, never through a system dialog, and a refusal from Core
(such as a chat whose work still runs) shows Core's own sentence.

`ChatThreadsOptions.layout` places the list. `"drawer"` (the default) suits a narrow
host. `"column"` suits a wide host. `ChatThreadsOptions.unavailableReason` disables the composer, with that sentence,
when the transport has nowhere to send a message that names no project.

## Humanness

Humanness is a whole number from 0 (fastest) to 100. Higher has the client add human-like timing and the odd harmless
mistake, for places that limit robots. Robot checks always pause for the person, at any level. It is also
the `humanness` option of a FluxNode.

`createHumannessControl(options)` is one reusable slider for a task, Flow or FluxNode. It holds no port: the host
gives it the level it read and a `commit`.

```ts
import { createHumannessControl, type ChatResult } from "@fluxiq/ui-components";

export function mountHumanness(container: HTMLElement, save: (humanness: number | null) => Promise<ChatResult<{ humanness?: number }>>) {
  const control = createHumannessControl({
    level: { own: 40, starting: 20 }, // `own` absent: it uses the starting value
    commit: (humanness) => save(humanness), // null clears
    label: "Humanness for this Flow"
  });
  container.append(control.element);
  return control;
}
```

A drag is sent once on release, and the arrow keys step by 5 and send once they rest. With the optional
`ChatTransport.taskSettings` port, each task's answer card ends with a small "Humanness" button that opens onto the
control.

## Theme

`styles/tokens.css` is the single token source. Dark is the default: `:root` holds the dark brand values.
`<html data-theme="light">` selects the derived light theme, and `data-theme="system"` follows the OS through
`prefers-color-scheme`. A host with its own design tokens may define the same names on an ancestor of the widget
instead. Geist and Geist Mono ship with the package and are declared in `styles/fonts.css`, which is separate so a host
that cannot load font files still builds from `tokens.css` alone.

```ts
import "@fluxiq/ui-components/styles/tokens.css";
import "@fluxiq/ui-components/styles/fonts.css";
```

Tokens: surfaces `--canvas --surface --surface-raised --surface-muted --hover`; rules `--divider --line --edge`;
text `--text --text-soft --muted --text-dim`; amber `--accent --accent-hover --accent-edge --accent-wash --accent-row
--accent-soft --accent-text --accent-ink`; status `--success --warning --danger` with `-soft` and `-text` variants;
focus `--focus --focus-width --focus-offset`; type `--font-sans --font-mono --chat-font --chat-mono --chat-size`; the
chat's `--bubble --code-bg --composer --composer-focus --send --send-text --send-off --send-off-text`; and
`--shadow --shadow-sm --radius --space-1..4 --chat-column`.

Every text pair is at least 4.5:1 (WCAG) in both themes. `light-dark()` is not used, because it needs a recent
browser and esbuild does not lower it.

## Clients

Every client mounts this chat. FluxIQ's own panel uses it as its only chat, in the assistant dock on every screen,
through a thin React host that supplies the transport, the confirm dialog, the attachment renderers and in-panel
navigation. Any other client mounts it from its own adapter, which supplies its transport and host bindings.

The package depends on `fluxiq` (for `fluxiq/ui`) and nothing in `fluxiq` depends on it.

## License

Source-available under the FluxIQ license included with this package.
