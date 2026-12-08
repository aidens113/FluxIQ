// The person-needed handler chain as a parking port around the person's (I4).
//
// Every question a run, a build or a repair puts to a person passes through one
// `AutomationStudioParkingPort`, and the conversation's port installs this decorator inside itself
// (`../../automation-parking/conversation-port.ts`), so every raiser is covered without changing
// one. Which handlers a need is offered to is read when the ask comes, from the run's own settings
// frame, so a run's, a FluxNode's and a workspace's registrations each reach the asks of the runs
// they set.
//
// **With no handler for an ask, nothing changes**: `open` and `awaitAnswer` call the inner port's
// own, with the same arguments, in the same order, and return what it returns.
//
// With handlers:
// - a person-only check is opened to the person as always; while the person is asked, the check
//   is offered to each handler in turn, and the person is always last (`./solve.ts`);
// - a permission question is opened to the person as always, then its handlers are told, only
//   ever to relay it (`./relay.ts`);
// - every other ask, a hold ask included, passes straight through.

import type { ResolvedSetting } from "@fluxiq/contracts/settings";
import type { AutomationStudioAsk } from "../../interaction/index.ts";
import type { AutomationStudioAskAnswer, AutomationStudioParkingPort } from "../../parking/index.ts";
import { automationStudioSettingEntry } from "../../run-settings/read-only/index.ts";
import { automationStudioProcessNeedHandlers, type AutomationStudioNeedHandlerRegistry } from "../registry/index.ts";
import { automationStudioNeedHandlerFactories } from "../default-factories.ts";
import type { AutomationStudioNeedHandlerFactory } from "../types.ts";
import { automationStudioNeedChainEntries } from "./entries.ts";
import { AUTOMATION_STUDIO_NEED_STEP_LOG, automationStudioNeed, automationStudioNeedKindOf } from "./need/index.ts";
import { automationStudioNeedRelay, type AutomationStudioNeedRelay } from "./relay.ts";
import { automationStudioNeedSolve } from "./solve.ts";
import type { AutomationStudioNeedChainEntry, AutomationStudioNeedContext, AutomationStudioNeedLog } from "./types.ts";

export type AutomationStudioNeedHandlerPortOptions = {
  /**
   * Turn the `handlers` setting's registrations into handlers, the first that serves one winning.
   * Default: the factories the engine bound (`automationStudioNeedHandlerFactories`), read per ask.
   */
  factories?: readonly AutomationStudioNeedHandlerFactory[] | undefined;
  /** In-process handlers. Default: this process's (`automationStudioProcessNeedHandlers`). */
  registry?: AutomationStudioNeedHandlerRegistry | undefined;
  /** The `handlers` setting as the current run resolved it. Default: the run's settings frame. */
  setting?: (() => ResolvedSetting | undefined) | undefined;
  /**
   * Records a handler's answer where the person answers, which keeps one answer per ask. Absent,
   * a handler's answer ends the person's wait and is the run's at once.
   */
  settle?: ((ask: AutomationStudioAsk, answer: AutomationStudioAskAnswer) => Promise<void>) | undefined;
  /** What the need says about its run. */
  context?: AutomationStudioNeedContext | undefined;
  /** Where one record per settled need goes. Default: the step log's `need` step. */
  log?: AutomationStudioNeedLog | undefined;
  now?: (() => number) | undefined;
};

const handlersSetting = (): ResolvedSetting | undefined => automationStudioSettingEntry("handlers");

export function automationStudioNeedHandlerPort(inner: AutomationStudioParkingPort, options: AutomationStudioNeedHandlerPortOptions = {}): AutomationStudioParkingPort {
  const now = options.now ?? Date.now;
  const log = options.log ?? AUTOMATION_STUDIO_NEED_STEP_LOG;
  const readSetting = options.setting ?? handlersSetting;
  /** Permission questions whose handlers are being told, until their raiser's wait is done. */
  const relays = new Map<string, AutomationStudioNeedRelay>();
  /** Asks whose relay a raiser's wait has taken over, so the relay's own end leaves it in place. */
  const waited = new Set<string>();
  const chainFor = (kind: "person_check" | "permission"): AutomationStudioNeedChainEntry[] =>
    automationStudioNeedChainEntries({ kind, setting: readSetting(), factories: options.factories ?? automationStudioNeedHandlerFactories.current(), registry: options.registry ?? automationStudioProcessNeedHandlers() });

  const openAndRelay = async (ask: AutomationStudioAsk, entries: readonly AutomationStudioNeedChainEntry[]): Promise<void> => {
    await inner.open(ask);
    const openedAt = now();
    const timeoutMs = typeof ask.timeoutMs === "number" && ask.timeoutMs > 0 ? ask.timeoutMs : null;
    const need = automationStudioNeed({ ask, kind: "permission", context: options.context, deadlineAtMs: timeoutMs === null ? null : openedAt + timeoutMs });
    const relay = automationStudioNeedRelay({ need, entries, now, log });
    relays.set(ask.askId, relay);
    void relay.done.then(() => {
      if (relays.get(ask.askId) === relay && !waited.has(ask.askId)) relays.delete(ask.askId);
    });
  };

  const port: AutomationStudioParkingPort = {
    open(ask) {
      if (automationStudioNeedKindOf(ask) !== "permission") return inner.open(ask);
      const entries = chainFor("permission");
      if (!entries.length) return inner.open(ask);
      return openAndRelay(ask, entries);
    }
  };
  const awaitInner = inner.awaitAnswer;
  if (!awaitInner) return port;
  port.awaitAnswer = (ask, wait) => {
    const relay = relays.get(ask.askId);
    if (relay) {
      waited.add(ask.askId);
      return relay.awaited(() => awaitInner.call(inner, ask, wait), wait.signal).finally(() => {
        waited.delete(ask.askId);
        relays.delete(ask.askId);
      });
    }
    if (automationStudioNeedKindOf(ask) !== "person_check") return awaitInner.call(inner, ask, wait);
    const entries = chainFor("person_check");
    if (!entries.length) return awaitInner.call(inner, ask, wait);
    return automationStudioNeedSolve({
      awaitInner: (raised, personWait) => awaitInner.call(inner, raised, personWait),
      ask,
      wait,
      need: automationStudioNeed({ ask, kind: "person_check", context: options.context, deadlineAtMs: wait.expiresAtMs ?? null }),
      entries,
      settle: options.settle,
      now,
      log
    });
  };
  return port;
}
