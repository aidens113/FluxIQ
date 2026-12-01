import type { FluxNodeRunPort } from "@fluxiq/ui-components";
import type { ConversationOnScreen } from "../../automation-studio/conversation";
import type { ProgramCommandTransport } from "../../automation-studio/data/program-transport";
import type { PanelModelKeysPort } from "../../model-keys";
import type { PanelConversationOptions } from "./panel-conversation-port";
import type { PanelChangesPort } from "../../panel-changes";
import type { ActivityTimers } from "../activity";
import type { PersonProject } from "./person-project";

/** What `createProgramChatTransport` needs besides the Studio's own transport. */
export type ProgramChatTransportOptions = {
  /**
   * The project the chat is about, asked at each request so a project change
   * needs no new transport. It follows the thread on screen, which may belong
   * to any project the person can see; undefined when no project is open and
   * no thread is chosen, and then nothing project-scoped is read.
   */
  projectId(): string | undefined;
  /**
   * Where a chat starts when no project is open: the person's own project (Core's first-project). Absent,
   * a chat with no project cannot start, and says so.
   */
  personProject?: PersonProject;
  /**
   * The Secret Keys program's transport, for whether a model key is enabled.
   * Absent, the chat has no `models` port and never claims a key is missing.
   */
  secretKeys?: ProgramCommandTransport;
  /**
   * The key card's port over the same program (`createPanelModelKeysPort`): handed to the chat as `modelKeys`, so
   * the empty state shows the card with Core's real key state, and told after a message that failed.
   */
  modelKeys?: PanelModelKeysPort;
  /** What the panel has open, asked at each send and each confirmed run so "run it" means the Flow on screen. */
  onScreen?(): ConversationOnScreen;
  /** The clock and timers the activity's paced status runs on; the browser's own when absent. */
  activityTimers?: ActivityTimers;
  /** The page's change stream, which says when a thread or the activity is worth reading again; the shared one when absent. */
  changes?: PanelChangesPort;
  /**
   * The FluxNode run port the chat follows runs through. Absent, one over `@fluxiq/sdk`'s client, connected
   * to the panel's own origin with the panel session (`createPanelFluxNodePort`); tests pass a fake.
   */
  fluxNodes?: FluxNodeRunPort;
  /**
   * Present: the chat is the panel's docked chat. Its chats are project chats; the person's earlier chats
   * from before every chat had a project (panel threads) are listed beside them and still open and
   * continue on the panel assistant's endpoints, but no new one is made there.
   */
  panel?: PanelConversationOptions;
};
