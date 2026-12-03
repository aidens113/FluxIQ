const SECRET_NAME = /(?:api|access|private|secret|signing|encryption)[_-]?key|secret|passw(?:or)?d|passphrase|token|credential/iu;

/** Whether a name in the file is one a person would put a secret under. A name ending in File is a path, never the secret itself. */
export function namesASecret(name: string): boolean {
  return SECRET_NAME.test(name) && !/file$/iu.test(name);
}
