import { resolveFluxIQDeploymentSettings } from "fluxiq/platform/profile";
import type { FluxNodeMountPorts } from "fluxiq/server";
import { appRouteIamContract } from "../../../../lib/app-route-iam";
import { getFluxIQWorkspaces } from "../../../../lib/fluxiq";
import { FLUXIQ_SESSION_COOKIE } from "../../../../lib/session-cookie";
import { sessionIdOf } from "../../../../lib/workspaces";
import { getKeySessionService } from "../../../../server/key-sessions";
import { fluxNodePanelOrigin } from "./panel-origin";
import { selectFluxNodeApiKey, type FluxNodeApiKeyDeps } from "./select-api-key";
import { selectFluxNodeSession } from "./select-session";

/** The one route path every FluxNode endpoint is decided under; the endpoint is the contract's variant. */
const FLUXNODE_ROUTE = "/api/fluxnode/v1/[...path]";

const API_KEY_DEPS: FluxNodeApiKeyDeps = { keySessions: getKeySessionService, workspaces: getFluxIQWorkspaces };

/** The panel's ports for Core's FluxNode mount: the session cookie, the panel's origin, and the three ways a person is proved. */
export function fluxNodeMountPorts(apiKeyDeps: FluxNodeApiKeyDeps = API_KEY_DEPS): FluxNodeMountPorts {
  return {
    sessionIdOf: (request) => sessionIdOf(request, FLUXIQ_SESSION_COOKIE),
    panelOrigin: (request) => fluxNodePanelOrigin(request, resolveFluxIQDeploymentSettings(process.env)),
    select: async ({ credential, endpoint, method, request }) => {
      const contract = appRouteIamContract(method === "GET" ? "GET" : "POST", FLUXNODE_ROUTE, endpoint);
      if (credential.kind === "api-key") return await selectFluxNodeApiKey(credential.token, contract, apiKeyDeps);
      return await selectFluxNodeSession(request, credential.kind, contract);
    }
  };
}
