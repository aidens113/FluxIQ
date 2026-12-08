import { ReleaseError } from './release-error.mjs';
import { refuseSecrets, requireCommit, requireImagePin, requireSha256, requireVersion } from './pins.mjs';

export const MANIFEST_SCHEMA = 2;

const shape = {
  top: ['schema', 'release', 'profile', 'platform', 'images', 'core', 'extension', 'browserHost', 'website', 'compatibility', 'runtime', 'migrations'],
  images: ['core', 'caddy', 'runner'],
  core: ['commit', 'versions'],
  versions: ['fluxiq', '@fluxiq/sdk', '@fluxiq/contracts', '@fluxiq/cloud'],
  extension: ['version', 'commit', 'artifactSha256', 'builtAgainstCoreCommit'],
  browserHost: ['version'],
  website: ['commit', 'artifactSha256'],
  compatibility: ['discoveryVersion', 'clientGatewayProtocols', 'minimumClient'],
  runtime: ['protocol', 'version', 'artifactDigest'],
  migrations: ['count', 'digest', 'ids'],
};

function object(value, name, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ReleaseError('manifest-shape', `${name} must be an object`);
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  const missing = keys.filter((key) => !(key in value));
  if (extra.length) throw new ReleaseError('manifest-unknown-field', `${name} has unknown field ${extra[0]}`);
  if (missing.length) throw new ReleaseError('manifest-shape', `${name} is missing ${missing[0]}`);
  return value;
}

/** Deployment digests identify containers; discovery's artifactDigest identifies built JS. */
export function validateManifest(value) {
  object(value, 'manifest', shape.top);
  refuseSecrets(value, 'manifest');
  if (value.schema !== MANIFEST_SCHEMA || value.platform !== 'linux/amd64') {
    throw new ReleaseError('manifest-schema', 'Expected release schema 2 and platform linux/amd64');
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value.release ?? '')) {
    throw new ReleaseError('manifest-release-id', 'Release must be a safe identifier of at most 80 characters');
  }
  if (!['self-hosted', 'service'].includes(value.profile)) {
    throw new ReleaseError('manifest-profile', 'A cloud release must select self-hosted or service explicitly');
  }
  const images = object(value.images, 'images', shape.images);
  for (const key of shape.images) requireImagePin(key, images[key]);
  const core = object(value.core, 'core', shape.core);
  requireCommit('core', core.commit);
  const versions = object(core.versions, 'core.versions', shape.versions);
  for (const key of shape.versions) requireVersion(key, versions[key]);
  const extension = object(value.extension, 'extension', shape.extension);
  requireVersion('extension', extension.version);
  requireCommit('extension', extension.commit);
  requireSha256('extension artifact', extension.artifactSha256);
  requireCommit('extension builtAgainstCoreCommit', extension.builtAgainstCoreCommit);
  if (extension.builtAgainstCoreCommit !== core.commit) {
    throw new ReleaseError('extension-core-mismatch', 'the extension was built against a Core commit other than this release\'s');
  }
  requireVersion('browser-host', object(value.browserHost, 'browserHost', shape.browserHost).version);
  const website = object(value.website, 'website', shape.website);
  requireCommit('website', website.commit);
  requireSha256('website artifact', website.artifactSha256);
  const compatibility = object(value.compatibility, 'compatibility', shape.compatibility);
  if (!Number.isInteger(compatibility.discoveryVersion) || !Array.isArray(compatibility.clientGatewayProtocols)
      || !compatibility.clientGatewayProtocols.length || !compatibility.minimumClient || typeof compatibility.minimumClient !== 'object') {
    throw new ReleaseError('manifest-compatibility', 'compatibility must name the discovery version, gateway protocols and minimum clients');
  }
  const runtime = object(value.runtime, 'runtime', shape.runtime);
  requireSha256('runtime artifactDigest', runtime.artifactDigest);
  const migrations = object(value.migrations, 'migrations', shape.migrations);
  requireSha256('migrations digest', migrations.digest);
  if (!Array.isArray(migrations.ids) || migrations.ids.length !== migrations.count || !migrations.count) {
    throw new ReleaseError('manifest-migrations', 'migrations must list every revision and its count');
  }
  return Object.freeze({ ...value });
}
