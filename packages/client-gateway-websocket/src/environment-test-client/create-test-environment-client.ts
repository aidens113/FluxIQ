import type { ClientGatewayReportedActionResult } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentClientError, environmentClientViewIssues, environmentParseCommand, environmentViewUpdate } from "../environment-client/index.ts";
import { findViewNode } from "./find-node.ts";
import { matchTransition } from "./match-transition.ts";
import type { TestEnvironmentClient, TestEnvironmentClientOptions, TestEnvironmentLink, TestEnvironmentPerformed, TestEnvironmentServerMessage } from "./types.ts";

type Answer = Omit<ClientGatewayReportedActionResult, "commandId">;

/**
 * An in-memory client for one environment, with no socket. It shows recorded
 * views (`screens`) and follows transition rules (`on`): an action on a node
 * moves it to another screen or answers data. It refuses what a real client
 * would: an undeclared action, parameters that do not fit, a node that is not
 * showing, and an action the node does not offer. It sends and receives the
 * client gateway's own messages, so it attaches to any gateway link.
 */
export function createTestEnvironmentClient(environment: Environment, options: TestEnvironmentClientOptions): TestEnvironmentClient {
  const names = Object.keys(options.screens);
  const first = options.start ?? names[0];
  if (first === undefined || !Object.hasOwn(options.screens, first)) {
    throw new EnvironmentClientError("environment_client.unknown_screen", `the start screen "${String(first)}" is not one of the screens: ${names.join(", ")}.`);
  }
  for (const name of names) {
    const issues = environmentClientViewIssues(environment, options.screens[name]!);
    if (issues.length > 0) throw new EnvironmentClientError("environment_client.screen_refused", `screen "${name}": ${issues.map((issue) => `${issue.code} ${issue.message}`).join("; ")}`);
  }
  for (const rule of options.on) {
    if (!Object.hasOwn(environment.actions, rule.action)) throw new EnvironmentClientError("environment.unknown_action", `a transition names "${rule.action}", which ${environment.id} does not declare.`);
    for (const screen of [rule.from, rule.to]) {
      if (screen !== undefined && !Object.hasOwn(options.screens, screen)) throw new EnvironmentClientError("environment_client.unknown_screen", `a transition names the screen "${screen}", which is not one of the screens: ${names.join(", ")}.`);
    }
  }

  let current = first;
  let link: TestEnvironmentLink | undefined;
  const done: TestEnvironmentPerformed[] = [];

  const requireLink = (): TestEnvironmentLink => {
    if (link === undefined) throw new EnvironmentClientError("environment_client.not_attached", "attach the client to a link first.");
    return link;
  };
  const viewNow = (): EnvironmentView => options.screens[current]!;

  async function sendView(): Promise<void> {
    await requireLink().send("client.state_update", environmentViewUpdate(environment, viewNow()));
  }

  function decide(actionType: string, parameters: JsonObject | undefined): { answer: Answer; performed?: TestEnvironmentPerformed } {
    const failed = (error: string, message: string): { answer: Answer } => ({ answer: { status: "failed", error, message } });
    const command = environmentParseCommand(environment, actionType, parameters);
    if (!command.ok) return failed(command.error, command.message);
    const view = viewNow();
    for (const ref of Object.values(command.refs)) {
      const node = findViewNode(view, ref);
      if (node === undefined) return failed("environment.target_not_found", `no node "${ref}" is showing on screen "${current}".`);
      if (!(node.actions ?? []).includes(command.name)) return failed("environment.action_not_offered", `node "${ref}" does not offer ${command.name} on screen "${current}".`);
    }
    const rule = matchTransition(options.on, { action: command.name, screen: current, refs: command.refs, params: command.params });
    if (rule === undefined) return failed("environment_client.no_transition", `no rule moves ${command.name} on screen "${current}".`);
    const performed: TestEnvironmentPerformed = { action: command.name, refs: command.refs, params: command.params, screen: current };
    if (rule.error !== undefined) return { answer: { status: "failed", error: rule.error }, performed };
    if (rule.to !== undefined) current = rule.to;
    const payload: JsonObject = {};
    if (command.action.returns !== "data") payload.view = viewNow() as unknown as JsonObject;
    if (rule.data !== undefined) payload.data = rule.data;
    return { answer: { status: "succeeded", payload }, performed };
  }

  return {
    environmentId: environment.id,
    screen: () => current,
    view: viewNow,
    performed: () => [...done],
    async attach(next, attachOptions = {}) {
      link = next;
      if (attachOptions.hello === false) return;
      await next.send("client.hello", {
        ...(options.clientId === undefined ? {} : { clientId: options.clientId }),
        clientType: "custom",
        name: options.name ?? environment.title,
        capabilities: [{ id: `${environment.id}.actions`, label: environment.title, kind: "action", actionTypes: Object.keys(environment.actions).map((name) => `${environment.id}.${name}`) }],
        metadata: { domainId: environment.id }
      });
    },
    sendView,
    async receive(message: TestEnvironmentServerMessage) {
      if (message.type === "server.session_ready") {
        await sendView();
        return;
      }
      if (message.type !== "server.execute_action") return;
      const command = message.payload as { commandId: string; actionType: string; parameters?: JsonObject };
      const outcome = decide(command.actionType, command.parameters);
      if (outcome.performed !== undefined) done.push(outcome.performed);
      await requireLink().send("client.action_result", { commandId: command.commandId, ...outcome.answer });
    }
  };
}
