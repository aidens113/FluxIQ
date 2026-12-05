// The workspace the home-access tests run in (t1114 phase B2): one service on the lending library (`../../library-lane.ts`)
// with two members, each owning one project. Who may use which project is the host's project access decision
// (`../../../homes/project-access.ts`), stood in for here by each project's owner, which a test may change.

import { complete } from "../../../../answer-first/tests/fake-library.ts";
import type { FluxNodeProjectAccess } from "../../../homes/index.ts";
import { findLoans, findLoansSpec, fluxNodeLane, person, type FluxNodeLane } from "../../library-lane.ts";

export const ANA = person("user.ana");
export const BO = person("user.bo");
const BY_TITLE = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
/** The lane's FluxNode with no check of its own and its judge off, so a run takes its result as it stands. */
export const unchecked = (over = {}) => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" }, ...over });
/** A script that explores for the Atlas loans, binds `title`, and declares how its rows are kept. */
export const learnAtlas = { taskProcessing: BY_TITLE, script: [findLoans({ $input: "title" }), complete("Found the loans.")] };
/** What a person is told of a home that is not theirs to use, or does not exist. */
export const refused = (field: "context.home" | "home") => ({ ok: false, refusal: { code: "invalid_request", message: `No project you may use has the id given as ${field}.` } });

export type TwoMembers = { lane: FluxNodeLane; ana: string; bo: string; owners: Map<string, string> };

/** One workspace with two members, each owning one project; a person may use the projects they own. */
export async function twoMembers(cleanups: (() => Promise<void>)[]): Promise<TwoMembers> {
  const owners = new Map<string, string>();
  const projectAccess: FluxNodeProjectAccess = async (who, projectId) => owners.get(projectId) === who.actorUserId;
  const lane = await fluxNodeLane(cleanups, { projectAccess });
  const ana = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
  const bo = (await lane.service.createProject({ name: "Bo's work", domainId: "library" })).id;
  owners.set(ana, "user.ana").set(bo, "user.bo");
  return { lane, ana, bo, owners };
}

/** The Flows a project holds, by id. */
export const flowsIn = async (lane: FluxNodeLane, projectId: string): Promise<string[]> => (await lane.service.listFlows(projectId)).map((entry) => entry.flow.flowId).sort();
