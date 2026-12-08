import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ReleaseError } from './release-error.mjs';
import { isLocalSpecifier, requireVersion } from './pins.mjs';

const CORE_PACKAGES = [
  ['fluxiq', 'packages/fluxiq/package.json'],
  ['@fluxiq/sdk', 'packages/sdk/package.json'],
  ['@fluxiq/contracts', 'packages/contracts/package.json'],
  ['@fluxiq/cloud', 'packages/cloud/package.json'],
];

async function readJson(path, code) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new ReleaseError(code, `cannot read ${path}`); }
}

async function readText(path, code) {
  try { return await readFile(path, 'utf8'); }
  catch { throw new ReleaseError(code, `cannot read ${path}`); }
}

/** Package name -> version from the Core checkout, each refused when it is a local link. */
export async function readCoreVersions(coreCheckout) {
  const versions = {};
  for (const [name, file] of CORE_PACKAGES) {
    const manifest = await readJson(resolve(coreCheckout, file), 'core-package-missing');
    versions[name] = requireVersion(name, manifest.version);
  }
  return versions;
}

/** Runtime dependencies of shipped package manifests must not point at local paths or the workspace. */
export async function refuseLocalLinks(checkout, shippedManifests) {
  for (const relative of shippedManifests) {
    const manifest = await readJson(resolve(checkout, relative), 'shipped-manifest-missing');
    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [name, specifier] of Object.entries(manifest[section] ?? {})) {
        if (isLocalSpecifier(specifier)) {
          throw new ReleaseError('version-local-link', `${relative} ${section}.${name} is "${specifier}", a local link; a shipped package names a published version`);
        }
      }
    }
  }
}

export async function readExtensionVersion(extensionCheckout) {
  const manifest = await readJson(resolve(extensionCheckout, 'apps/extension/package.json'), 'extension-package-missing');
  return requireVersion('extension', manifest.version);
}

export async function readBrowserHostVersion(extensionCheckout) {
  const manifest = await readJson(resolve(extensionCheckout, 'packages/browser-host/package.json'), 'browser-host-package-missing');
  return requireVersion('browser-host', manifest.version);
}

/** The runtime bundle identity `scripts/runtime-build-identity.mjs` stamped into the built Core. */
export async function readRuntimeIdentity(coreCheckout) {
  const stamp = await readJson(resolve(coreCheckout, 'packages/fluxiq/dist/runtime-build-identity.json'), 'runtime-identity-missing');
  const identity = stamp.identity;
  if (!identity || identity.protocol !== 'fluxiq.core-runtime-identity.v1' || !/^[a-f0-9]{64}$/.test(identity.artifactDigest ?? '')) {
    throw new ReleaseError('runtime-identity-invalid', 'the Core runtime identity stamp is malformed; rebuild with scripts/runtime-build-identity.mjs');
  }
  return { protocol: identity.protocol, version: identity.version, artifactDigest: identity.artifactDigest };
}

/** What Core's discovery reports: its document version, gateway protocols and oldest accepted clients. */
export async function readClientCompatibility(coreCheckout) {
  const contract = await readText(resolve(coreCheckout, 'packages/contracts/src/platform/discovery/discovery-document.ts'), 'discovery-source-missing');
  const versions = await readText(resolve(coreCheckout, 'packages/contracts/src/platform/gateway/protocol-versions.ts'), 'discovery-source-missing');
  const builder = await readText(resolve(coreCheckout, 'apps/web/src/app/api/discovery/build-discovery-document.ts'), 'discovery-source-missing');
  const discoveryVersion = /FLUXIQ_DISCOVERY_VERSION\s*=\s*(\d+)/.exec(contract);
  const protocols = /CLIENT_GATEWAY_PROTOCOL_VERSIONS\s*=\s*Object\.freeze\(\[([^\]]*)\]/.exec(versions);
  const minimum = /minimumClient:\s*\{([^}]*)\}/.exec(builder);
  if (!discoveryVersion || !protocols || !minimum) {
    throw new ReleaseError('compatibility-source-unreadable', 'discovery compatibility values were not found where Core defines them');
  }
  const minimumClient = {};
  for (const match of minimum[1].matchAll(/"([a-z][a-z0-9-]*)"\s*:\s*"(\d+\.\d+\.\d+)"/g)) minimumClient[match[1]] = match[2];
  const clientGatewayProtocols = [...protocols[1].matchAll(/"(\d+\.\d+)"/g)].map((match) => match[1]);
  if (!clientGatewayProtocols.length || !Object.keys(minimumClient).length) {
    throw new ReleaseError('compatibility-source-unreadable', 'discovery protocols or minimum clients are empty');
  }
  return { discoveryVersion: Number(discoveryVersion[1]), clientGatewayProtocols, minimumClient };
}

async function sourceFiles(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'tests' || entry.name === 'node_modules') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) found.push(...await sourceFiles(path));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) found.push(path);
  }
  return found;
}

/**
 * Core has no single migration registry: each store owns its ordered `NNNN_name` ids. The release names
 * every id found in the shipped source and a digest over the sorted list, so a new revision changes the release.
 */
export async function readMigrationRevisions(coreCheckout) {
  const ids = new Set();
  const files = await sourceFiles(resolve(coreCheckout, 'packages/fluxiq/src'));
  for (let start = 0; start < files.length; start += 64) {
    const texts = await Promise.all(files.slice(start, start + 64).map((file) => readFile(file, 'utf8')));
    for (const text of texts) for (const match of text.matchAll(/\bid:\s*"(\d{4}[_.][A-Za-z0-9_.-]+)"/g)) ids.add(match[1]);
  }
  if (!ids.size) throw new ReleaseError('migrations-not-found', 'no schema migration ids were found in packages/fluxiq/src');
  const sorted = [...ids].sort();
  return { count: sorted.length, digest: createHash('sha256').update(sorted.join('\n')).digest('hex'), ids: sorted };
}
