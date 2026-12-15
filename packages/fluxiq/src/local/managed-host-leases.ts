// Binds run-scoped `managedHosts.bindRun` leases (and `AutomationStudioHostLeaseScope` during
// active managed-host FluxNode runs) so `fluxiq/local` cleanly supports remote managed hosts.

import type { ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { FluxIQ as FluxIQRuntime } from "../framework/index.ts";
import {
  AutomationStudioHostLeaseAuthority,
  AutomationStudioHostLeaseScope,
  AutomationStudioHostResourceScheduler
} from "../runtime/project-agents/host-resources/index.ts";

type LocalFluxNodes = FluxIQRuntime["programs"]["fluxNodes"];
type LocalFluxNodeCaller = Parameters<LocalFluxNodes["start"]>[0];

type BoundLease = {
  readonly sessionId: string;
  readonly kind: "recording" | "run";
  readonly refId: string;
  active: boolean;
  release: () => void;
};

export type LocalManagedHostLeaseController = {
  readonly fluxNodes: LocalFluxNodes;
  close(): Promise<void>;
};

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function sessionDeclaredDomain(session: ClientGatewaySession): string | null {
  const raw = session.metadata?.domainId;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function resolveProjectDomain(runtime: FluxIQRuntime, projectId: string): Promise<string | undefined> {
  const summary = await runtime.programs.automationStudio.projects.findProjectSummary(projectId);
  return typeof summary.domainId === "string" && summary.domainId.trim() ? summary.domainId.trim() : undefined;
}

/** Tracks recording and FluxNode run leases for `clientGateway`-enrolled hosts in `fluxiq/local`. */
export function createLocalManagedHostLeases(runtime: FluxIQRuntime): LocalManagedHostLeaseController {
  const gateway = runtime.programs.clientGateway;
  const inner = runtime.programs.fluxNodes;
  const leaseAuthority = AutomationStudioHostLeaseAuthority.for(runtime.programs.automationStudio);
  const recordingLeases = new Map<string, BoundLease>();
  const recordingSessionById = new Map<string, string>();
  const runLeases = new Map<string, BoundLease>();
  const pendingRunLeases = new Set<BoundLease>();
  const runWatchers = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const backgroundWork = new Set<Promise<void>>();
  let closed = false;
  let nextEpoch = 0;

  const isSessionReady = (sessionId: string): boolean =>
    gateway.snapshot().sessions.some(
      (session) => session.sessionId === sessionId && session.status === "ready" && session.disconnectedAt === undefined
    );

  const bindSessionLease = (input: {
    session: ClientGatewaySession;
    kind: "recording" | "run";
    refId: string;
    projectId: string;
    expectedDomainId?: string | null | undefined;
    lease?: { resourceKey: string; epoch: number; sessionId: string; holder: { role: string; briefId: string } };
    extraIsCurrent?: () => boolean;
  }): BoundLease | undefined => {
    if (closed) return undefined;
    if (!input.session.managedHostId || !input.session.trustedClientId) return undefined;
    if (input.session.status !== "ready" || input.session.disconnectedAt !== undefined) return undefined;
    const domainId = sessionDeclaredDomain(input.session);
    if (!domainId) return undefined;
    if (typeof input.expectedDomainId === "string" && input.expectedDomainId.trim() !== "" && input.expectedDomainId.trim() !== domainId) {
      return undefined;
    }
    if (input.kind === "run" && recordingLeases.has(input.session.sessionId)) {
      return undefined;
    }
    const lease = input.lease ?? {
      resourceKey: `host:${input.session.managedHostId}`,
      epoch: (nextEpoch += 1),
      sessionId: input.session.sessionId,
      holder: { role: "fluxnode-run", briefId: input.refId }
    };
    const entry: BoundLease = {
      sessionId: input.session.sessionId,
      kind: input.kind,
      refId: input.refId,
      active: true,
      release: () => undefined
    };
    try {
      const releaseInner = gateway.managedHosts.bindRun({
        sessionId: input.session.sessionId,
        projectId: input.projectId,
        domainId,
        runId: input.refId,
        lease,
        isCurrent: () => !closed && entry.active && isSessionReady(input.session.sessionId) && (input.extraIsCurrent?.() ?? true)
      });
      entry.release = () => {
        if (!entry.active) return;
        entry.active = false;
        releaseInner();
      };
      return entry;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("managed_host.invalid_run_binding")) {
        return undefined;
      }
      throw error;
    }
  };

  const releaseRecordingBySession = (sessionId: string): void => {
    const existing = recordingLeases.get(sessionId);
    if (!existing) return;
    recordingLeases.delete(sessionId);
    recordingSessionById.delete(existing.refId);
    existing.release();
  };

  const releaseRun = (runId: string): void => {
    const entry = runLeases.get(runId);
    if (entry) {
      runLeases.delete(runId);
      entry.release();
    }
  };

  const releaseSession = (sessionId: string): void => {
    releaseRecordingBySession(sessionId);
    for (const entry of pendingRunLeases) {
      if (entry.sessionId === sessionId) {
        pendingRunLeases.delete(entry);
        entry.release();
      }
    }
    for (const [runId, entry] of runLeases.entries()) {
      if (entry.sessionId === sessionId) {
        runLeases.delete(runId);
        entry.release();
        runWatchers.get(runId)?.controller.abort();
      }
    }
  };

  const unsubscribe = gateway.onEvent((event) => {
    if (event.type === "session.disconnected") {
      releaseSession(event.session.sessionId);
    }
  });

  const watchRun = async (caller: LocalFluxNodeCaller, runId: string, controller: AbortController): Promise<void> => {
    try {
      const outcome = await inner.events(caller, runId, 0, controller.signal);
      if (!outcome.ok) return;
      for await (const _event of outcome.value) {
        if (controller.signal.aborted) break;
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      console.warn("[FluxIQ] Local managed-host run watcher stopped unexpectedly.", error);
    } finally {
      runWatchers.delete(runId);
      releaseRun(runId);
    }
  };

  const selectManagedSession = (targetSessionId: string | undefined, explicitDomain: string | undefined): ClientGatewaySession | undefined => {
    const ready = gateway.snapshot().sessions.filter(
      (session) => session.status === "ready" && session.disconnectedAt === undefined
    );
    if (targetSessionId !== undefined) {
      const target = ready.find((session) => session.sessionId === targetSessionId);
      return target?.managedHostId ? target : undefined;
    }
    if (!explicitDomain) return undefined;
    const hasNonManaged = ready.some((session) => session.managedHostId === undefined);
    if (hasNonManaged) return undefined;
    const candidates = ready.filter(
      (session) =>
        session.managedHostId !== undefined
        && sessionDeclaredDomain(session) === explicitDomain
        && !recordingLeases.has(session.sessionId)
    );
    return candidates.length === 1 ? candidates[0] : undefined;
  };

  const wrappedStartRecording: LocalFluxNodes["startRecording"] = async (caller, request) => {
    const outcome = await inner.startRecording(caller, request);
    if (outcome.ok && outcome.value.sessionId && outcome.value.projectId) {
      const session = gateway.snapshot().sessions.find((item) => item.sessionId === outcome.value.sessionId);
      if (session) {
        releaseRecordingBySession(session.sessionId);
        const entry = bindSessionLease({
          session,
          kind: "recording",
          refId: outcome.value.recordingId,
          projectId: outcome.value.projectId,
          expectedDomainId: outcome.value.domainId
        });
        if (entry) {
          recordingLeases.set(session.sessionId, entry);
          recordingSessionById.set(outcome.value.recordingId, session.sessionId);
        }
      }
    }
    return outcome;
  };

  const wrappedStopRecording: LocalFluxNodes["stopRecording"] = async (caller, request) => {
    const outcome = await inner.stopRecording(caller, request);
    if (outcome.ok) {
      const sessionId = outcome.value.sessionId ?? recordingSessionById.get(outcome.value.recordingId);
      if (sessionId) releaseRecordingBySession(sessionId);
    }
    return outcome;
  };

  const wrappedStart: LocalFluxNodes["start"] = async (caller, request) => {
    const projectId = request.context?.home?.projectId ?? (await inner.recordingHome?.());
    const explicitDomain = request.spec?.runtime
      ?? (request.flow !== undefined && projectId ? await resolveProjectDomain(runtime, projectId) : undefined)
      ?? runtime.activeDomainId
      ?? undefined;
    const targetSession = selectManagedSession(request.context?.clientSessionId, explicitDomain);
    const sessionDomain = targetSession ? sessionDeclaredDomain(targetSession) : null;

    if (
      closed
      || !targetSession
      || !targetSession.managedHostId
      || !sessionDomain
      || !projectId
      || recordingLeases.has(targetSession.sessionId)
      || (explicitDomain !== undefined && explicitDomain !== sessionDomain)
    ) {
      return await inner.start(caller, request);
    }

    nextEpoch += 1;
    const epoch = nextEpoch;
    const resourceKey = `host:${targetSession.managedHostId}`;
    const scheduler = new AutomationStudioHostResourceScheduler({
      capacity: 1,
      acquire: () => ({ resourceKey, epoch, sessionId: targetSession.sessionId }),
      release: () => undefined
    });
    const scope = new AutomationStudioHostLeaseScope(scheduler, { binding: leaseAuthority.forDomain(sessionDomain) });

    type StartResult = Awaited<ReturnType<LocalFluxNodes["start"]>>;
    let resolveStart!: (value: StartResult) => void;
    let rejectStart!: (error: unknown) => void;
    const startReady = new Promise<StartResult>((resolve, reject) => {
      resolveStart = resolve;
      rejectStart = reject;
    });
    let startSettled = false;

    const executeScopedRun = async (): Promise<void> => {
      try {
        await scope.run({ role: "fluxnode-run", briefId: `local-run.${epoch}` }, async (lease) => {
          const scopedLease = {
            resourceKey: lease.resourceKey,
            epoch: lease.epoch,
            sessionId: targetSession.sessionId,
            holder: lease.holder
          };
          const preliminary = bindSessionLease({
            session: targetSession,
            kind: "run",
            refId: `pending.${epoch}`,
            projectId,
            expectedDomainId: sessionDomain,
            lease: scopedLease,
            extraIsCurrent: () => scheduler.isCurrent(lease)
          });
          if (preliminary) pendingRunLeases.add(preliminary);

          let outcome: StartResult;
          try {
            outcome = await inner.start(caller, request);
          } catch (error) {
            if (preliminary) {
              pendingRunLeases.delete(preliminary);
              preliminary.release();
            }
            if (!startSettled) {
              startSettled = true;
              rejectStart(error);
            }
            return;
          }

          if (preliminary) {
            pendingRunLeases.delete(preliminary);
            preliminary.release();
          }

          startSettled = true;
          resolveStart(outcome);

          if (!outcome.ok || outcome.value.state !== "running" || closed) {
            return;
          }

          const runId = outcome.value.runId;
          const runLease = bindSessionLease({
            session: targetSession,
            kind: "run",
            refId: runId,
            projectId,
            expectedDomainId: sessionDomain,
            lease: scopedLease,
            extraIsCurrent: () => scheduler.isCurrent(lease)
          });
          if (runLease) runLeases.set(runId, runLease);

          const controller = new AbortController();
          const done = watchRun(caller, runId, controller);
          runWatchers.set(runId, { controller, done });
          await done;
        });
      } catch (error) {
        if (!startSettled) {
          startSettled = true;
          rejectStart(error);
          return;
        }
        if (!closed && !isAbortError(error)) {
          console.warn("[FluxIQ] Local managed-host run scope ended with error.", error);
        }
      }
    };

    const scopedRun = executeScopedRun();
    backgroundWork.add(scopedRun);
    void scopedRun.finally(() => {
      backgroundWork.delete(scopedRun);
    });

    return await startReady;
  };

  const fluxNodes: LocalFluxNodes = {
    ...inner,
    start: wrappedStart,
    startRecording: wrappedStartRecording,
    stopRecording: wrappedStopRecording
  };

  return {
    fluxNodes,
    close: async () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      const watchers = [...runWatchers.values()];
      runWatchers.clear();
      for (const watcher of watchers) watcher.controller.abort();
      await Promise.allSettled([...watchers.map((watcher) => watcher.done), ...backgroundWork]);
      for (const entry of pendingRunLeases) entry.release();
      pendingRunLeases.clear();
      for (const entry of runLeases.values()) entry.release();
      runLeases.clear();
      for (const entry of recordingLeases.values()) entry.release();
      recordingLeases.clear();
      recordingSessionById.clear();
    }
  };
}
