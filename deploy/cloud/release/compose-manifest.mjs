import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ReleaseError } from './release-error.mjs';
import { refuseSecrets, requireCommit, requireImagePin, requireSha256 } from './pins.mjs';
import {
  readBrowserHostVersion, readClientCompatibility, readCoreVersions, readExtensionVersion,
  readMigrationRevisions, readRuntimeIdentity, refuseLocalLinks,
} from './read-sources.mjs';
import { validateManifest } from './validate-manifest.mjs';

function section(inputs, name) {
  const value = inputs[name];
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ReleaseError('input-missing', `inputs.${name} is required`);
  return value;
}

/**
 * Composes release manifest schema 2 from explicit inputs (images, commits, artifact hashes, checkout paths)
 * and the versions and identities read from the checkouts. Refuses anything unpinned with a named error.
 */
export async function composeManifest(inputs, { baseDirectory = process.cwd() } = {}) {
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw new ReleaseError('input-missing', 'inputs must be an object');
  refuseSecrets(inputs);
  const images = section(inputs, 'images');
  const core = section(inputs, 'core');
  const extension = section(inputs, 'extension');
  const website = section(inputs, 'website');
  const coreCheckout = resolve(baseDirectory, core.checkout ?? '');
  const extensionCheckout = resolve(baseDirectory, extension.checkout ?? '');
  if (!core.checkout || !extension.checkout) throw new ReleaseError('input-missing', 'core.checkout and extension.checkout are required');

  const coreImage = requireImagePin('core', images.core);
  const caddyImage = requireImagePin('caddy', images.caddy);
  const runnerImage = requireImagePin('runner', images.runner);
  const coreCommit = requireCommit('core', core.commit);
  const extensionCommit = requireCommit('extension', extension.commit);
  const builtAgainst = requireCommit('extension builtAgainstCoreCommit', extension.builtAgainstCoreCommit);
  const websiteCommit = requireCommit('website', website.commit);
  const extensionArtifact = requireSha256('extension artifact', extension.artifactSha256);
  const websiteArtifact = requireSha256('website artifact', website.artifactSha256);
  if (builtAgainst !== coreCommit) {
    throw new ReleaseError('extension-core-mismatch', `the extension was built against Core ${builtAgainst}, not this release's Core ${coreCommit}`);
  }

  for (const [list, checkout] of [[core.shippedManifests, coreCheckout], [extension.shippedManifests, extensionCheckout]]) {
    if (list !== undefined && !Array.isArray(list)) throw new ReleaseError('input-missing', 'shippedManifests must be a list of paths');
    await refuseLocalLinks(checkout, list ?? []);
  }

  return validateManifest({
    schema: 2,
    release: inputs.release,
    profile: inputs.profile,
    platform: inputs.platform ?? 'linux/amd64',
    images: { core: coreImage, caddy: caddyImage, runner: runnerImage },
    core: { commit: coreCommit, versions: await readCoreVersions(coreCheckout) },
    extension: {
      version: await readExtensionVersion(extensionCheckout),
      commit: extensionCommit,
      artifactSha256: extensionArtifact,
      builtAgainstCoreCommit: builtAgainst,
    },
    browserHost: { version: await readBrowserHostVersion(extensionCheckout) },
    website: { commit: websiteCommit, artifactSha256: websiteArtifact },
    compatibility: await readClientCompatibility(coreCheckout),
    runtime: await readRuntimeIdentity(coreCheckout),
    migrations: await readMigrationRevisions(coreCheckout),
  });
}

export async function composeManifestFile(inputsPath, outputPath) {
  let inputs;
  try { inputs = JSON.parse(await readFile(inputsPath, 'utf8')); }
  catch { throw new ReleaseError('input-unreadable', 'release inputs are not readable JSON'); }
  const manifest = await composeManifest(inputs, { baseDirectory: dirname(resolve(inputsPath)) });
  await writeFile(resolve(outputPath), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node compose-manifest.mjs INPUTS.json NEW_MANIFEST.json');
    const manifest = await composeManifestFile(process.argv[2], process.argv[3]);
    process.stdout.write(`Composed ${manifest.release} (schema 2).\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
