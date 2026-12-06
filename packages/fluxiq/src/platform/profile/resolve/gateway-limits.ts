import type { FluxIQProfile } from "@fluxiq/contracts/platform";
import { serverSetting, type ServerSettingsLayer } from "../../server-settings/layer/index.ts";
import type { FluxIQDeploymentSettings } from "../types.ts";
import { parseIntegerSetting } from "./parse-integer-setting.ts";

const LOCAL_LIMITS = { maxFrameBytes: 256 * 1024 * 1024, helloDeadlineMs: null, messagesPerSecond: null, messageBurst: null, pendingPairingsPerAddress: null, pendingPairingsTotal: 1000 };
const HOSTED_LIMITS = { maxFrameBytes: 16 * 1024 * 1024, helloDeadlineMs: 10000, messagesPerSecond: 50, messageBurst: 200, pendingPairingsPerAddress: 5, pendingPairingsTotal: 1000 };

/** The gateway's frame, handshake, rate and pairing limits for a profile, overridden from the server settings layer. */
export function resolveGatewayLimits(profile: FluxIQProfile, server?: ServerSettingsLayer): FluxIQDeploymentSettings["gateway"]["limits"] {
  const base = profile === "local" ? LOCAL_LIMITS : HOSTED_LIMITS;
  const p = "server.gateway.limits.";
  return {
    maxFrameBytes: parseIntegerSetting(`${p}maxFrameBytes`, serverSetting(`${p}maxFrameBytes`, server), base.maxFrameBytes, false) as number,
    helloDeadlineMs: parseIntegerSetting(`${p}helloDeadlineMs`, serverSetting(`${p}helloDeadlineMs`, server), base.helloDeadlineMs, true),
    messagesPerSecond: parseIntegerSetting(`${p}messagesPerSecond`, serverSetting(`${p}messagesPerSecond`, server), base.messagesPerSecond, true),
    messageBurst: parseIntegerSetting(`${p}messageBurst`, serverSetting(`${p}messageBurst`, server), base.messageBurst, true),
    pendingPairingsPerAddress: parseIntegerSetting(`${p}pendingPairingsPerAddress`, serverSetting(`${p}pendingPairingsPerAddress`, server), base.pendingPairingsPerAddress, true),
    pendingPairingsTotal: parseIntegerSetting(`${p}pendingPairingsTotal`, serverSetting(`${p}pendingPairingsTotal`, server), base.pendingPairingsTotal, false) as number
  };
}
