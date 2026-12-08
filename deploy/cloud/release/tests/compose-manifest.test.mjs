import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { composeManifest, composeManifestFile } from '../compose-manifest.mjs';
import { validateManifest } from '../validate-manifest.mjs';
import { COMMIT, OTHER_COMMIT, inputs, manifest, writeCheckouts } from './manifest-fixture.mjs';

async function withCheckouts(body) {
  const temp = await mkdtemp(resolve(tmpdir(), 'fluxiq-manifest-'));
  try { return await body(temp, await writeCheckouts(temp)); }
  finally { await rm(temp, { recursive: true, force: true }); }
}

test('composes a schema 2 manifest from inputs and checkout sources', () => withCheckouts(async (_, checkouts) => {
  const result = await composeManifest(inputs(checkouts));
  assert.equal(result.schema, 2);
  assert.deepEqual(result.core.versions, manifest.core.versions);
  assert.deepEqual(result.compatibility, manifest.compatibility);
  assert.equal(result.runtime.artifactDigest, manifest.runtime.artifactDigest);
  assert.deepEqual(result.migrations.ids, ['0001_base']);
  assert.equal(result.extension.version, '0.1.0');
  assert.equal(result.browserHost.version, '0.1.0');
  assert.doesNotThrow(() => validateManifest(result));
}));

const mutations = {
  'image-not-pinned': (i) => { i.images.core = 'ghcr.io/example/fluxiq-core:latest'; },
  'image-digest-placeholder': (i) => { i.images.caddy = `caddy@sha256:${'0'.repeat(64)}`; },
  'image-digest-missing': (i) => { delete i.images.runner; },
  'commit-not-full-sha': (i) => { i.core.commit = 'main'; },
  'commit-not-full-sha ': (i) => { i.website.commit = 'HEAD'; },
  'commit-not-full-sha  ': (i) => { i.extension.commit = COMMIT.slice(0, 7); },
  'artifact-hash-not-sha256': (i) => { i.extension.artifactSha256 = 'md5:abc'; },
  'artifact-hash-not-sha256 ': (i) => { i.website.artifactSha256 = 'abc123'; },
  'extension-core-mismatch': (i) => { i.extension.builtAgainstCoreCommit = OTHER_COMMIT; },
  'secret-field': (i) => { i.website.apiKey = 'x'; },
  'secret-value': (i) => { i.release = 'sk-abcdefghijklmnopqrstuvwx'; },
};
for (const [name, change] of Object.entries(mutations)) {
  const code = name.trim();
  test(`refuses ${code}: ${JSON.stringify(change.toString().slice(0, 48))}`, () => withCheckouts(async (_, checkouts) => {
    const bad = inputs(checkouts);
    change(bad);
    await assert.rejects(() => composeManifest(bad), { name: 'ReleaseError', code });
  }));
}

test('refuses a local link in a package version or in a shipped package manifest', () => withCheckouts(async (_, checkouts) => {
  for (const version of ['link:../sdk', 'file:../sdk', 'workspace:*', '../sdk', 'C:/sdk']) {
    await writeFile(resolve(checkouts.core, 'packages/sdk/package.json'), JSON.stringify({ name: '@fluxiq/sdk', version }));
    await assert.rejects(() => composeManifest(inputs(checkouts)), { code: 'version-local-link' });
  }
  await writeFile(resolve(checkouts.core, 'packages/sdk/package.json'), JSON.stringify({ name: '@fluxiq/sdk', version: '0.12.0' }));
  await mkdir(resolve(checkouts.extension, 'dist'), { recursive: true });
  for (const specifier of ['link:../core', 'workspace:*', 'file:../core', '../core']) {
    await writeFile(resolve(checkouts.extension, 'dist/package.json'), JSON.stringify({ dependencies: { fluxiq: specifier } }));
    const bad = inputs(checkouts);
    bad.extension.shippedManifests = ['dist/package.json'];
    await assert.rejects(() => composeManifest(bad), { code: 'version-local-link' });
  }
}));

test('writes the manifest file, never over an existing one', () => withCheckouts(async (temp, checkouts) => {
  const source = resolve(temp, 'inputs.json');
  const out = resolve(temp, 'manifest.json');
  await writeFile(source, JSON.stringify(inputs(checkouts)));
  await composeManifestFile(source, out);
  assert.equal(JSON.parse(await readFile(out, 'utf8')).schema, 2);
  await assert.rejects(() => composeManifestFile(source, out), { code: 'EEXIST' });
}));

test('composes from the real Core and extension checkouts when they are present', async (context) => {
  const core = resolve(import.meta.dirname, '../../../..');
  const extension = resolve(core, '../!FluxIQWebExtension');
  let versions;
  try {
    await readFile(resolve(core, 'packages/fluxiq/dist/runtime-build-identity.json'));
    await readFile(resolve(extension, 'apps/extension/package.json'));
  } catch {
    context.skip('real checkouts (a built Core and the sibling extension) are not both present');
    return;
  }
  const real = inputs({ core, extension });
  versions = (await composeManifest(real)).core.versions;
  assert.match(versions.fluxiq, /^\d+\.\d+\.\d+/);
});
