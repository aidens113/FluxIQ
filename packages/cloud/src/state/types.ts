import type { CloudDriverName, CloudProfile } from "../config/index.ts";

/**
 * What a deployment created, recorded in `<state>/state.json` as `up` goes,
 * so `down` removes exactly that and nothing else, even after a failed `up`.
 * Containers, networks, volumes and the built image are also found by their
 * project label; this file adds what a label cannot mark (generated secret
 * files, images pulled because they were absent, the exported and trusted
 * certificate). With the remote driver the labels are swept on the remote
 * host's engine; on this machine only the images it built and sent there,
 * recorded here, and the base images its builds pulled are removed.
 */
export type CloudState = {
  version: 1;
  project: string;
  profile: CloudProfile;
  driver: CloudDriverName;
  /** `absent` is a state synthesised when no file exists: nothing recorded, labels still swept. */
  phase: "absent" | "starting" | "up" | "stopped";
  stateFile: string;
  bundleDir: string;
  /** Where Compose ran the bundle: the bundle itself, or its copy on the remote host. */
  composeDir: string;
  composeFiles: string[];
  composeEnvFile: string;
  coreImage: string;
  publicOrigin: string;
  mailUi: string | null;
  generatedSecrets: string[];
  /** Images pulled where the deployment runs because they were absent. */
  pulledImages: string[];
  /** Images pulled on this machine for a build (base images) when the deployment runs elsewhere; down removes them here. */
  buildPulledImages: string[];
  /** Images built on this machine and sent to the remote host (the remote driver); down removes them here while they carry the project's label. */
  sentImages: string[];
  networks: string[];
  exportedCa: string | null;
  trustedCa: { thumbprint: string } | null;
};
