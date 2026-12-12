import { describe, expect, expectTypeOf, it } from "vitest";
import { FLUXNODE_API_BASE_PATH } from "@fluxiq/contracts/fluxnode";
import {
  FluxIQ as ClientFluxIQ,
  type DeleteRecordingsOptions as ClientDeleteRecordingsOptions,
  type DescribeRecordingOptions as ClientDescribeRecordingOptions,
  type FluxNodeDeleteRecordingsResponse as ClientDeleteRecordingsResponse,
  type FluxNodeListRecordingsResponse as ClientListRecordingsResponse,
  type FluxNodeRecording as ClientRecording,
  type FluxNodeRecordingStatus as ClientRecordingStatus,
  type ListRecordingsOptions as ClientListRecordingsOptions,
  type StartRecordingOptions as ClientStartRecordingOptions,
  type StopRecordingOptions as ClientStopRecordingOptions
} from "../../client.ts";
import {
  FluxIQ as NodeFluxIQ,
  FluxNodeApiError,
  type DeleteRecordingsOptions,
  type DescribeRecordingOptions,
  type FluxNodeDeleteRecordingsResponse,
  type FluxNodeListRecordingsResponse,
  type FluxNodeRecording,
  type FluxNodeRecordingStatus,
  type ListRecordingsOptions,
  type StartRecordingOptions,
  type StopRecordingOptions
} from "../../index.ts";

type CapturedCall = {
  method: string;
  path: string;
  body: unknown;
};

function createRecordingFetch() {
  const calls: CapturedCall[] = [];
  const sampleRecording: FluxNodeRecording = {
    recordingId: "rec_1",
    projectId: "proj_1",
    name: "Checkout",
    description: "Record checkout",
    archived: false,
    status: "recording",
    domainId: "kiosk",
    clientId: "client_1",
    sessionId: "sess_1",
    startedAt: 100,
    updatedAt: 100,
    eventCount: 0,
    noteCount: 0
  };
  let failNextWith: { status: number; code: string; message: string } | undefined;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = init?.method ?? "GET";
    const rawBody = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const path = `${url.pathname}${url.search}`;
    calls.push({ method, path, body: rawBody });

    if (failNextWith) {
      const failure = failNextWith;
      failNextWith = undefined;
      return new Response(JSON.stringify({ error: { code: failure.code, message: failure.message } }), {
        status: failure.status,
        headers: { "content-type": "application/json" }
      });
    }

    if (path === `${FLUXNODE_API_BASE_PATH}/recordings/start`) return json(sampleRecording);
    if (path === `${FLUXNODE_API_BASE_PATH}/recordings/stop`) {
      return json({ ...sampleRecording, status: "completed", endedAt: 200, updatedAt: 200, eventCount: 3 });
    }
    if (path.startsWith(`${FLUXNODE_API_BASE_PATH}/recordings/`) && path.endsWith("/describe")) {
      return json({ ...sampleRecording, status: "completed", endedAt: 200, updatedAt: 300, archived: true });
    }
    if (url.pathname === `${FLUXNODE_API_BASE_PATH}/recordings`) {
      return json({ recordings: [sampleRecording], total: 1, limit: 10, offset: 20 });
    }
    if (path === `${FLUXNODE_API_BASE_PATH}/recordings/delete`) {
      return json({ deletedRecordingIds: ["rec_1", "rec_2"], deletedProposalIds: ["prop_1"] });
    }
    return json({ error: { code: "invalid_request", message: "Unexpected path" } }, 404);
  };

  return {
    calls,
    fetch: mockFetch,
    failNext(status: number, code: string, message: string) {
      failNextWith = { status, code, message };
    }
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("@fluxiq/sdk recording lifecycle methods", () => {
  it("exposes startRecording, stopRecording, describeRecording, listRecordings and deleteRecordings on the browser-safe client", async () => {
    const mock = createRecordingFetch();
    const fluxiq = await ClientFluxIQ.connect({
      url: "https://fluxiq.example.org",
      credential: { type: "api-key", key: "fxk_live.0123456789abcdef" },
      fetch: mock.fetch
    });

    const started = await fluxiq.startRecording({
      description: "Record checkout",
      home: "proj_1",
      clientId: "client_1",
      sessionId: "sess_1",
      domainId: "kiosk"
    });
    expect(started).toMatchObject({ recordingId: "rec_1", projectId: "proj_1", status: "recording" });

    const stoppedDefault = await fluxiq.stopRecording();
    expect(stoppedDefault.status).toBe("completed");

    await fluxiq.stopRecording({
      sessionId: "sess_1",
      clientId: "client_1",
      recordingId: "rec_1",
      home: "proj_1"
    });

    const described = await fluxiq.describeRecording("rec 1/special", {
      name: "Checkout",
      description: "Updated",
      archived: true,
      home: "proj_1"
    });
    expect(described.archived).toBe(true);

    const listedDefault = await fluxiq.listRecordings();
    expect(listedDefault.total).toBe(1);

    const listedFiltered = await fluxiq.listRecordings({ home: "proj_1", limit: 10, offset: 20 });
    expect(listedFiltered).toMatchObject({ total: 1, limit: 10, offset: 20 });

    const deleted = await fluxiq.deleteRecordings({ recordingIds: ["rec_1", "rec_2"], home: "proj_1" });
    expect(deleted).toEqual({ deletedRecordingIds: ["rec_1", "rec_2"], deletedProposalIds: ["prop_1"] });

    expect(mock.calls).toEqual([
      {
        method: "POST",
        path: `${FLUXNODE_API_BASE_PATH}/recordings/start`,
        body: { description: "Record checkout", home: { projectId: "proj_1" }, clientId: "client_1", sessionId: "sess_1", domainId: "kiosk" }
      },
      {
        method: "POST",
        path: `${FLUXNODE_API_BASE_PATH}/recordings/stop`,
        body: {}
      },
      {
        method: "POST",
        path: `${FLUXNODE_API_BASE_PATH}/recordings/stop`,
        body: { sessionId: "sess_1", clientId: "client_1", recordingId: "rec_1", home: { projectId: "proj_1" } }
      },
      {
        method: "POST",
        path: `${FLUXNODE_API_BASE_PATH}/recordings/rec%201%2Fspecial/describe`,
        body: { description: "Updated", name: "Checkout", archived: true, home: { projectId: "proj_1" } }
      },
      {
        method: "GET",
        path: `${FLUXNODE_API_BASE_PATH}/recordings`,
        body: undefined
      },
      {
        method: "GET",
        path: `${FLUXNODE_API_BASE_PATH}/recordings?home=proj_1&limit=10&offset=20`,
        body: undefined
      },
      {
        method: "POST",
        path: `${FLUXNODE_API_BASE_PATH}/recordings/delete`,
        body: { recordingIds: ["rec_1", "rec_2"], home: { projectId: "proj_1" } }
      }
    ]);
  });

  it("throws FluxNodeApiError when the server refuses a recording call and exports matching types from both entries", async () => {
    const mock = createRecordingFetch();
    const fluxiq = await ClientFluxIQ.connect({
      url: "http://127.0.0.1:4321",
      fetch: mock.fetch
    });
    mock.failNext(400, "invalid_request", "No active recording matches that request.");
    await expect(fluxiq.stopRecording()).rejects.toMatchObject({
      name: "FluxNodeApiError",
      status: 400,
      code: "protocol",
      apiCode: "invalid_request",
      message: "No active recording matches that request."
    });
    expect(FluxNodeApiError).toBeTypeOf("function");

    expectTypeOf<NodeFluxIQ["startRecording"]>().toEqualTypeOf<ClientFluxIQ["startRecording"]>();
    expectTypeOf<NodeFluxIQ["stopRecording"]>().toEqualTypeOf<ClientFluxIQ["stopRecording"]>();
    expectTypeOf<NodeFluxIQ["describeRecording"]>().toEqualTypeOf<ClientFluxIQ["describeRecording"]>();
    expectTypeOf<NodeFluxIQ["listRecordings"]>().toEqualTypeOf<ClientFluxIQ["listRecordings"]>();
    expectTypeOf<NodeFluxIQ["deleteRecordings"]>().toEqualTypeOf<ClientFluxIQ["deleteRecordings"]>();

    expectTypeOf<StartRecordingOptions>().toEqualTypeOf<ClientStartRecordingOptions>();
    expectTypeOf<StopRecordingOptions>().toEqualTypeOf<ClientStopRecordingOptions>();
    expectTypeOf<DescribeRecordingOptions>().toEqualTypeOf<ClientDescribeRecordingOptions>();
    expectTypeOf<ListRecordingsOptions>().toEqualTypeOf<ClientListRecordingsOptions>();
    expectTypeOf<DeleteRecordingsOptions>().toEqualTypeOf<ClientDeleteRecordingsOptions>();
    expectTypeOf<FluxNodeRecording>().toEqualTypeOf<ClientRecording>();
    expectTypeOf<FluxNodeRecordingStatus>().toEqualTypeOf<ClientRecordingStatus>();
    expectTypeOf<FluxNodeListRecordingsResponse>().toEqualTypeOf<ClientListRecordingsResponse>();
    expectTypeOf<FluxNodeDeleteRecordingsResponse>().toEqualTypeOf<ClientDeleteRecordingsResponse>();
  });
});
