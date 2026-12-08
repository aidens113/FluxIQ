import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const COMMIT = 'a'.repeat(39) + '1';
export const OTHER_COMMIT = 'b'.repeat(39) + '2';
const hex = (seed) => seed.repeat(64 / seed.length);

/** A release manifest of schema 2 that passes validateManifest. */
export const manifest = {
  schema: 2, release: 'test-1.0.0', profile: 'service', platform: 'linux/amd64',
  images: {
    core: `ghcr.io/example/fluxiq-core@sha256:${hex('0123456789abcdef')}`,
    caddy: `caddy@sha256:${hex('abcdef0123456789')}`,
    runner: `ghcr.io/example/fluxiq-runner@sha256:${hex('fedcba9876543210')}`,
  },
  core: { commit: COMMIT, versions: { fluxiq: '0.89.9', '@fluxiq/sdk': '0.12.0', '@fluxiq/contracts': '0.46.0', '@fluxiq/cloud': '0.1.0' } },
  extension: { version: '0.1.0', commit: OTHER_COMMIT, artifactSha256: hex('13579bdf'), builtAgainstCoreCommit: COMMIT },
  browserHost: { version: '0.1.0' },
  website: { commit: OTHER_COMMIT, artifactSha256: hex('2468ace0') },
  compatibility: { discoveryVersion: 1, clientGatewayProtocols: ['0.1', '0.2'], minimumClient: { 'browser-extension': '0.1.0' } },
  runtime: { protocol: 'fluxiq.core-runtime-identity.v1', version: '0.89.9', artifactDigest: hex('0f1e2d3c') },
  migrations: { count: 1, digest: hex('9876abcd'), ids: ['0001_base'] },
};

async function put(root, file, content) {
  const path = resolve(root, file);
  await mkdir(resolve(path, '..'), { recursive: true });
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
}

/** Minimal Core and extension checkouts holding only what the composer reads. */
export async function writeCheckouts(root) {
  const core = resolve(root, 'core');
  const extension = resolve(root, 'extension');
  for (const [file, name, version] of [
    ['packages/fluxiq', 'fluxiq', '0.89.9'], ['packages/sdk', '@fluxiq/sdk', '0.12.0'],
    ['packages/contracts', '@fluxiq/contracts', '0.46.0'], ['packages/cloud', '@fluxiq/cloud', '0.1.0'],
  ]) await put(core, `${file}/package.json`, { name, version });
  await put(core, 'packages/contracts/src/platform/discovery/discovery-document.ts', 'export const FLUXIQ_DISCOVERY_VERSION = 1;\n');
  await put(core, 'packages/contracts/src/platform/gateway/protocol-versions.ts', 'export const CLIENT_GATEWAY_PROTOCOL_VERSIONS = Object.freeze(["0.1", "0.2"] as const);\n');
  await put(core, 'apps/web/src/app/api/discovery/build-discovery-document.ts', '    minimumClient: { "browser-extension": "0.1.0" },\n');
  await put(core, 'packages/fluxiq/dist/runtime-build-identity.json', { identity: manifest.runtime && { schema: 1, ...manifest.runtime } });
  await put(core, 'packages/fluxiq/src/store/migration.ts', 'const m = { id: "0001_base", sql: "" };\n');
  await put(extension, 'apps/extension/package.json', { name: 'ext', version: '0.1.0' });
  await put(extension, 'packages/browser-host/package.json', { name: 'host', version: '0.1.0' });
  return { core, extension };
}

/** Explicit inputs that compose successfully against `writeCheckouts`. */
export function inputs(checkouts) {
  return {
    release: 'test-1.0.0', profile: 'service', platform: 'linux/amd64', images: { ...manifest.images },
    core: { checkout: checkouts.core, commit: COMMIT },
    extension: { checkout: checkouts.extension, commit: OTHER_COMMIT, builtAgainstCoreCommit: COMMIT, artifactSha256: manifest.extension.artifactSha256 },
    website: { commit: OTHER_COMMIT, artifactSha256: manifest.website.artifactSha256 },
  };
}
