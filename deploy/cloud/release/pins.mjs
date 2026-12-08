import { ReleaseError } from './release-error.mjs';

const imagePin = /^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/;
const placeholderDigest = /(?:sha256:)?([a-f0-9])\1{63}$/;
const semver = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const localSpecifier = /^(?:link:|file:|workspace:|portal:|\.{1,2}[\\/]|\/|~|[A-Za-z]:[\\/]|\\\\)/;
const secretKey = /secret|password|passwd|credential|private[-_]?key|api[-_]?key|access[-_]?key|bearer|(?:^|[-_])token(?:$|[-_])|auth(?:orization)?$/i;
const secretValue = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{16,}|\bghp_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[bp]-[A-Za-z0-9-]{10,}|:\/\/[^/\s:@]+:[^/\s@]+@/;

/** An image reference must be an immutable sha256 digest, never a tag or a placeholder. */
export function requireImagePin(name, value) {
  if (typeof value !== 'string' || !value) {
    throw new ReleaseError('image-digest-missing', `${name} image is missing`);
  }
  if (placeholderDigest.test(value) || /REPLACE/i.test(value)) {
    throw new ReleaseError('image-digest-placeholder', `${name} image carries a placeholder digest`);
  }
  if (!imagePin.test(value)) {
    throw new ReleaseError('image-not-pinned', `${name} image must be a registry image pinned as name@sha256:<64 hex>, not a tag`);
  }
  return value;
}

/** A source commit is a full 40-hex id: a branch name, HEAD or a short sha moves or is ambiguous. */
export function requireCommit(name, value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{40}$/.test(value)) {
    throw new ReleaseError('commit-not-full-sha', `${name} commit must be 40 lowercase hex characters, not a branch, HEAD or a short sha`);
  }
  if (/^(.)\1{39}$/.test(value)) {
    throw new ReleaseError('commit-not-full-sha', `${name} commit is a placeholder`);
  }
  return value;
}

/** An artifact hash is a bare sha256 hex digest of the built artifact. */
export function requireSha256(name, value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value) || /^(.)\1{63}$/.test(value)) {
    throw new ReleaseError('artifact-hash-not-sha256', `${name} must be a real sha256 (64 lowercase hex characters)`);
  }
  return value;
}

/** A recorded version is plain semver, never a link, file, workspace or path specifier. */
export function requireVersion(name, value) {
  if (typeof value !== 'string' || localSpecifier.test(value)) {
    throw new ReleaseError('version-local-link', `${name} version "${String(value)}" is a local link or path`);
  }
  if (!semver.test(value)) {
    throw new ReleaseError('version-invalid', `${name} version "${value}" is not a semantic version`);
  }
  return value;
}

export function isLocalSpecifier(value) {
  return typeof value === 'string' && localSpecifier.test(value);
}

/** Refuses any field name or value that looks like a credential, at any depth. */
export function refuseSecrets(value, path = 'inputs') {
  if (Array.isArray(value)) value.forEach((item, index) => refuseSecrets(item, `${path}[${index}]`));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (secretKey.test(key)) throw new ReleaseError('secret-field', `${path}.${key} looks like a secret field; a release manifest never carries secrets`);
      refuseSecrets(item, `${path}.${key}`);
    }
  } else if (typeof value === 'string' && secretValue.test(value)) {
    throw new ReleaseError('secret-value', `${path} holds a value that looks like a credential`);
  }
}
