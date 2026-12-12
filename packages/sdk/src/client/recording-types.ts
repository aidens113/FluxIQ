// Remote recording lifecycle request options and response types exposed by `@fluxiq/sdk`.
export type {
  FluxNodeDeleteRecordingsResponse,
  FluxNodeListRecordingsResponse,
  FluxNodeRecording,
  FluxNodeRecordingStatus
} from "@fluxiq/contracts/fluxnode";

/** Options for starting a remote recording on an authorized connected client (`POST /recordings/start`). */
export type StartRecordingOptions = {
  description: string;
  home?: string;
  clientId?: string;
  sessionId?: string;
  domainId?: string;
};

/** Options for stopping an active remote recording (`POST /recordings/stop`). */
export type StopRecordingOptions = {
  sessionId?: string;
  clientId?: string;
  recordingId?: string;
  home?: string;
};

/** Fields to update on an existing recording (`POST /recordings/{recordingId}/describe`). */
export type DescribeRecordingOptions = {
  description?: string;
  name?: string;
  archived?: boolean;
  home?: string;
};

/** Query parameters for listing recordings in authorized projects (`GET /recordings`). */
export type ListRecordingsOptions = {
  home?: string;
  limit?: number;
  offset?: number;
};

/** Options for deleting recordings in authorized projects (`POST /recordings/delete`). */
export type DeleteRecordingsOptions = {
  recordingIds: string[];
  home?: string;
};
