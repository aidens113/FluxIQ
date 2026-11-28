import type { ClientGatewayActionProgress } from "@fluxiq/contracts/client-gateway";
import { bindAutomationStudioActivityStatus, type AutomationStudioActivityStatusBinding } from "../../activity/index.ts";
import { automationStudioActivityProgressWords } from "./words.ts";

type Tracked = {
  readonly binding: AutomationStudioActivityStatusBinding;
  /** Whether a wait was said for this command and not yet ended by `acting`. */
  waiting: boolean;
  /** The last progress said for this command, so a client repeating itself adds no event. */
  last: string | undefined;
};

/**
 * Which unit of work each running command was sent from, so a client's
 * progress on it (`client.action_progress`, t1099) is said as a live status
 * on that unit -- the build or run waiting on the command -- and on no other.
 *
 * The dispatcher `track`s a command as it sends it, inside the unit's async
 * context, and calls what `track` returns when the command settles (its
 * result, timeout or cancel), after which a progress on it is dropped. A
 * command sent outside every unit of work is not tracked.
 */
export class AutomationStudioActivityCommandProgress {
  private readonly live = new Map<string, Tracked>();

  /** Remembers `commandId` with the current unit of work; the returned function forgets it, and is safe to call more than once. */
  track(commandId: string): () => void {
    const binding = bindAutomationStudioActivityStatus();
    if (binding === undefined) return () => undefined;
    const tracked: Tracked = { binding, waiting: false, last: undefined };
    this.live.set(commandId, tracked);
    return () => {
      if (this.live.get(commandId) === tracked) this.live.delete(commandId);
    };
  }

  /**
   * Says `progress` on its command's unit of work: a wait as a status-only
   * event in Core's words, `acting` as the end of a wait said before. A
   * progress on a command not tracked, an `acting` with no wait before it, and
   * a repeat of the last thing said are dropped. True when an event was said.
   */
  receive(progress: ClientGatewayActionProgress): boolean {
    const tracked = this.live.get(progress.commandId);
    if (tracked === undefined) return false;
    if (progress.kind === "acting" && !tracked.waiting) return false;
    const key = `${progress.kind}|${progress.reason ?? ""}|${progress.seconds ?? ""}`;
    if (key === tracked.last) return false;
    tracked.last = key;
    tracked.waiting = progress.kind !== "acting";
    tracked.binding.emit(automationStudioActivityProgressWords(progress, tracked.binding.startedLabel));
    return true;
  }
}
