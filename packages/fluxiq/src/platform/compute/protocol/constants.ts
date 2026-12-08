/** The control protocol's version; a host on another version is admitted only to update (design section 3). */
export const COMPUTE_PROTOCOL_VERSION = 1;
/** A control frame larger than this closes the connection; byte streams travel on data connections. */
export const COMPUTE_MAX_CONTROL_FRAME_BYTES = 1024 * 1024;
/** The panel listener's path prefix, behind one Caddy block `handle /api/platform/v1/compute/channel*`. */
export const COMPUTE_CHANNEL_PATH = "/api/platform/v1/compute/channel";
/** Where a host dials a data connection for one stream: `${COMPUTE_CHANNEL_PATH}/streams/<streamId>`. */
export const COMPUTE_STREAM_PATH = `${COMPUTE_CHANNEL_PATH}/streams`;
/** Docker Engine floor a host must run (L4). */
export const COMPUTE_MIN_DOCKER_MAJOR = 25;
