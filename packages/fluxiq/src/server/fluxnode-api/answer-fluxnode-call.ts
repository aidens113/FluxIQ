import {
  FLUXNODE_API_METHODS,
  FLUXNODE_EVENT_STREAM,
  fluxNodeAnswerEventRequestSchema,
  fluxNodeDeleteRecordingsRequestSchema,
  fluxNodeDescribeRecordingRequestSchema,
  fluxNodeExportFlowByIdRequestSchema,
  fluxNodeExportFlowRequestSchema,
  fluxNodeFieldSchemas,
  fluxNodeImportFlowRequestSchema,
  fluxNodeListRecordingsQuerySchema,
  fluxNodeListRunsQuerySchema,
  fluxNodeNameSchema,
  fluxNodeRegisterSpecRequestSchema,
  fluxNodeRunControlSchema,
  fluxNodeStartRecordingRequestSchema,
  fluxNodeStartRunRequestSchema,
  fluxNodeStopRecordingRequestSchema,
  fluxNodeStopRunRequestSchema,
  type FluxNodeApiEndpoint
} from "@fluxiq/contracts/fluxnode";
import type { FluxNodeCaller, FluxNodeService, FluxNodeServiceOutcome } from "../../framework/automation-service/service/fluxnode/index.ts";
import { bodyRefusalCode } from "./body-refusal-code.ts";
import type { FluxNodeCall, FluxNodeReply } from "./fluxnode-call.ts";
import type { FluxNodeHttpRefusal } from "./http-refusal.ts";
import { parseFluxNodeBody, type FluxNodeBodySchema } from "./parse-fluxnode-body.ts";
import { routeFluxNodePath, type FluxNodeRoute } from "./route-fluxnode-path.ts";

type Context = { service: FluxNodeService; caller: FluxNodeCaller; call: FluxNodeCall; maxBodyBytes: number };

/**
 * Answers one FluxNode API call as `caller`: the path, the method, the body against the
 * contracts' schema, then the service. Who the caller is was decided before this, by the
 * server that received the call (open mode on loopback, or a signed-in person on the panel's
 * mount); nothing here reads a credential. The service refuses another person's run itself.
 */
export async function answerFluxNodeCall(service: FluxNodeService, caller: FluxNodeCaller, call: FluxNodeCall, maxBodyBytes: number): Promise<FluxNodeReply> {
  const route = routeFluxNodePath(call.url.pathname);
  if (route.endpoint === "malformed") return refusal({ code: "invalid_request", message: "Malformed request path." });
  if (route.endpoint === "unknown") return refusal({ code: "invalid_request", status: 404, message: "There is no such FluxNode endpoint." });
  const allowed: readonly string[] = FLUXNODE_API_METHODS[route.endpoint];
  if (!allowed.includes(call.method)) return refusal({ code: "invalid_request", status: 405, message: `This endpoint takes ${allowed.join(" or ")}.`, headers: { allow: allowed.join(", ") } });
  return dispatch({ service, caller, call, maxBodyBytes }, route.endpoint, route);
}

async function dispatch(context: Context, endpoint: FluxNodeApiEndpoint, route: FluxNodeRoute): Promise<FluxNodeReply> {
  const { service, caller } = context;
  const runId = "runId" in route ? route.runId : undefined;
  const name = "name" in route ? route.name : undefined;
  const recordingId = "recordingId" in route ? route.recordingId : undefined;
  if (runId !== undefined && !fluxNodeFieldSchemas.id.safeParse(runId).success) return refusal({ code: "unknown_run", message: "There is no such run." });
  if (recordingId !== undefined && !fluxNodeFieldSchemas.id.safeParse(recordingId).success) return refusal({ code: "invalid_request", message: "No recording has that id." });
  if (endpoint === "specs") return withBody(context, fluxNodeRegisterSpecRequestSchema, false, (body) => service.register(caller, body));
  if (endpoint === "runs") {
    if (context.call.method === "GET") return withQuery(context, fluxNodeListRunsQuerySchema, (query) => service.list(caller, query));
    return withBody(context, fluxNodeStartRunRequestSchema, false, (body) => service.start(caller, body));
  }
  if (endpoint === "run") return outcome(await service.get(caller, runId!));
  if (endpoint === "runEvents") return events(context, runId!);
  if (endpoint === "runAnswers") return withBody(context, fluxNodeAnswerEventRequestSchema, false, (body) => service.answer(caller, runId!, body));
  if (endpoint === "runStop") return withBody(context, fluxNodeStopRunRequestSchema, true, (body) => service.stop(caller, runId!, body));
  if (endpoint === "runControl") return withBody(context, fluxNodeRunControlSchema, false, (body) => service.control(caller, runId!, body));
  if (endpoint === "runEvidence") return outcome(await service.evidence(caller, runId!));
  if (endpoint === "flowImport") return withBody(context, fluxNodeImportFlowRequestSchema, false, (body) => service.importFlow(caller, body));
  if (endpoint === "flowExport") return withBody(context, fluxNodeExportFlowByIdRequestSchema, false, (body) => service.exportFlowById(caller, body));
  if (endpoint === "recordings") return withQuery(context, fluxNodeListRecordingsQuerySchema, (query) => service.listRecordings(caller, query));
  if (endpoint === "recordingsStart") return withBody(context, fluxNodeStartRecordingRequestSchema, false, (body) => service.startRecording(caller, body));
  if (endpoint === "recordingsStop") return withBody(context, fluxNodeStopRecordingRequestSchema, true, (body) => service.stopRecording(caller, body));
  if (endpoint === "recordingDescribe") return withBody(context, fluxNodeDescribeRecordingRequestSchema, false, (body) => service.describeRecording(caller, recordingId!, body));
  if (endpoint === "recordingsDelete") return withBody(context, fluxNodeDeleteRecordingsRequestSchema, false, (body) => service.deleteRecordings(caller, body));
  const nameCheck = fluxNodeNameSchema.safeParse(name);
  if (!nameCheck.success) return refusal({ code: "unknown_fluxnode", message: "There is no such FluxNode." });
  return withBody(context, fluxNodeExportFlowRequestSchema, true, (body) => service.exportFlow(caller, nameCheck.data, body));
}

async function withQuery<T, R>(context: Context, schema: FluxNodeBodySchema<T>, use: (query: T) => Promise<FluxNodeServiceOutcome<R>>): Promise<FluxNodeReply> {
  const query: Record<string, string> = {};
  for (const [key, value] of context.call.url.searchParams) query[key] = value;
  const parsed = parseFluxNodeBody(schema, query);
  if (!parsed.ok) return refusal({ code: "invalid_request", message: "The query was not valid.", issues: parsed.issues });
  return outcome(await use(parsed.value));
}

async function events(context: Context, runId: string): Promise<FluxNodeReply> {
  const { call } = context;
  const text = call.header("last-event-id") ?? call.url.searchParams.get(FLUXNODE_EVENT_STREAM.afterQuery) ?? "0";
  if (!/^\d{1,15}$/u.test(text.trim())) return refusal({ code: "invalid_request", message: "The position to resume after must be an event number." });
  const controller = new AbortController();
  const answered = await context.service.events(context.caller, runId, Number(text.trim()), controller.signal);
  if (!answered.ok) return refusal(answered.refusal);
  return { kind: "events", events: answered.value, controller };
}

/** Parses the body (an empty one reads as `{}` where `emptyIsObject`), then calls the service with it. */
async function withBody<T, R>(context: Context, schema: FluxNodeBodySchema<T>, emptyIsObject: boolean, use: (body: T) => Promise<FluxNodeServiceOutcome<R>>): Promise<FluxNodeReply> {
  const read = await context.call.readBody(context.maxBodyBytes);
  if (!read.ok) {
    return refusal(read.reason === "too_large"
      ? { code: "invalid_request", message: `The request body is larger than ${context.maxBodyBytes} bytes.`, headers: { connection: "close" } }
      : { code: "invalid_request", message: "The request body is not JSON." });
  }
  const parsed = parseFluxNodeBody(schema, read.empty && emptyIsObject ? {} : read.value);
  if (!parsed.ok) return refusal({ code: bodyRefusalCode(parsed.issues), message: "The request body was not valid.", issues: parsed.issues });
  return outcome(await use(parsed.value));
}

function outcome<T>(answered: FluxNodeServiceOutcome<T>): FluxNodeReply {
  return answered.ok ? { kind: "json", body: answered.value } : refusal(answered.refusal);
}

function refusal(value: FluxNodeHttpRefusal): FluxNodeReply {
  return { kind: "refusal", refusal: value };
}
