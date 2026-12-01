import { mountFluxNodeRequest } from "fluxiq/server";
import { fluxNodeMountPorts } from "./ports";

/** Answers one FluxNode API call for the person it proves to be. */
export async function mountFluxNode(request: Request): Promise<Response> {
  return await mountFluxNodeRequest(request, fluxNodeMountPorts());
}
