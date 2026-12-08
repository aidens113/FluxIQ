import type { CloudConfig } from "../config/index.ts";

/** An optional Compose fragment of deploy/compose/ (its file name there) and when a config adds it. */
export type ComposeFragment = { file: string; when(config: CloudConfig): boolean };

/**
 * Lines added to a copied file at an anchor line (matched trimmed): after or
 * before it, unless the file already holds `unlessPresent`. A missing anchor
 * is an error naming it, never a silently unchanged file.
 */
export type PlannedInsertion = { anchor: string; position: "after" | "before"; lines: readonly string[]; unlessPresent?: string };

/** A secret file the deployment mounts, and whether `up` may generate it when absent. */
export type PlannedSecret = {
  /** The Compose secret's name (`/run/secrets/<name>` in the container). */
  name: string;
  /** The file on the host, absolute. */
  file: string;
  /** What `up` writes when the file is absent; `operator` files are never generated. */
  generate: "token" | "setup-code" | "keyring" | "stripe-mock-key" | "webhook-secret" | "operator";
};

/** A file the plan renders into the secrets volume (Core's /run/secrets), from the config alone: it holds no secret and is rewritten on every `up`. */
export type PlannedRenderedFile = {
  /** The file's name in the volume (`/run/secrets/<name>`). */
  name: string;
  /** The same text, bundle-relative, in the rendered bundle. */
  bundlePath: string;
  content: string;
};

/** One file of the rendered bundle: written from text, or copied from the Core checkout's deploy/ (with the plan's insertions, if any). */
export type PlannedFile = { content: string } | { copyFrom: string; insertions?: readonly PlannedInsertion[] };

/**
 * Everything `up` will do, decided from the config alone: pure and
 * deterministic, so the same config always plans the same deployment and
 * `render` can write it without deploying.
 */
export type CloudPlan = {
  config: CloudConfig;
  project: string;
  packageVersion: string;
  publicOrigin: string;
  stateFile: string;
  /** Where the bundle is written on this machine. */
  bundleDir: string;
  /** Where Compose runs it: the bundle itself, or its copy on the remote host. */
  composeDir: string;
  /** The address a rehearsal's smoke reaches the deployment's published ports at: loopback, or the remote host. */
  connectHost: string;
  /** Bundle-relative, in the order Compose reads them. */
  composeFiles: string[];
  /** Bundle-relative: the values Compose interpolates into the files. */
  composeEnvFile: string;
  /** Bundle-relative path to contents, sorted by path. */
  files: Record<string, PlannedFile>;
  coreImage: string;
  /** Images the deployment pulls where it runs (Caddy, the sinks). */
  pulledImages: string[];
  dockerfile: string;
  services: string[];
  networks: { edge: string; provisioning: string | null; runners: string };
  volumes: string[];
  /** The volume Core reads its secrets from (/run/secrets), filled by the driver from the secret files. */
  secretsVolume: string;
  secrets: PlannedSecret[];
  /** Files rendered into the secrets volume beside the secrets (the commerce configuration). */
  renderedFiles: PlannedRenderedFile[];
  /** Where Caddy's local root certificate is exported for clients to pin (tls internal only). */
  exportedCa: string | null;
  /** Mailpit's web view and API, on the loopback of the host Compose runs on. */
  mailUi: string | null;
  /** The Pebble sink: the volume with its TLS root, and where its issuing root is read; null without it. */
  acmeSink: { certsVolume: string; rootsUrl: string; caRootInVolume: string } | null;
  /** Dedicated browsers: the runner image Core's docker driver starts, how up builds it, and where Core reads the authority runners trust; null without them. */
  environments: PlannedEnvironments | null;
};

/** The runner image of a deployment's dedicated browsers and how it is built. */
export type PlannedEnvironments = {
  image: string;
  context: string;
  /** Inside the context. */
  dockerfile: string;
  /** Run in the context before the image is built, each a program and its arguments. */
  prepare: string[][];
  /** The secrets volume's name for the rehearsal's root (Caddy's local one or Pebble's), which runners trust; null where public authorities serve. */
  authoritySecret: string | null;
};
