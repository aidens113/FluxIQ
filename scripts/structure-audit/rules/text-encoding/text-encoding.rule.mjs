// A text file never holds UTF-8 that was decoded as cp1252 and written back.
//
// Why. Writing a file through a shell redirect or PowerShell's `Set-Content`
// reads UTF-8 bytes as cp1252 (or Latin-1) and saves the result as UTF-8
// again, so one character becomes two or three: a middle dot becomes a
// capital A with a circumflex followed by a different dot, an ellipsis or an
// em dash becomes an a with a circumflex followed by a euro sign and more.
// On 2026-11-28 a commit did this to the separator a client joined a value's
// lines with, and the tests could not see it: they built their expected text
// from the same constant, so corrupted text was compared with itself and
// passed. An October commit did the same to a comment. Nothing else notices
// until a person reads the text, so the audit does.
//
// What is counted, in every file the audit sees whose name ends in a text
// extension (source, tests, scripts, Markdown, JSON, CSS, HTML, YAML, plain
// text), per line: U+00C2 or U+00C3 immediately followed by a character a
// cp1252 decode of a UTF-8 continuation byte produces (U+0080 to U+00BF, or
// one of the cp1252 specials: the euro sign, the trademark sign, curly
// quotes, dashes, the ellipsis, bullets, daggers and the accented S, Z, O-E
// and Y ligature letters), and U+00E2 followed by the euro sign or by a
// single low quote and a not sign (the cp1252 reading of the three-byte
// punctuation block). Reports and documentation are scanned like source.
//
// What is allowed. Real text is untouched: `· … — £ × é ã Ã ü ñ`, CJK, emoji,
// and a capital A with a tilde before an ASCII letter (Portuguese `ÃO`) are
// not corruption. A file that must show such a sequence on purpose writes it
// with `\u` escapes (`"\u00C3\u201A"`), which is plain ASCII on disk. There is
// no allow list and no baseline: a finding always fails.
//
// The holes, stated rather than hidden. Corruption that lost the second byte
// (a lone capital A with a circumflex) cannot be told from real text and is
// not seen, and a file in a text extension this rule does not list is not
// read. The fix is always to restore the character, not to quiet the rule.

export const id = "text-encoding";
export const title = "No file holds UTF-8 text that was decoded as cp1252 and re-encoded";

const TEXT_FILE = /\.(?:[cm]?[jt]sx?|json|css|html?|mdx?|ya?ml|txt)$/i;

const CONTINUATION_AS_CP1252 =
  "\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122";
export const MOJIBAKE = new RegExp(`[\u00C2\u00C3][${CONTINUATION_AS_CP1252}]|\u00E2\u20AC|\u00E2\u201A\u00AC`);

export function run(ctx) {
  const findings = [];
  for (const file of ctx.files) {
    if (!TEXT_FILE.test(file)) continue;
    const path = ctx.normalize(file);
    ctx.read(file).split("\n").forEach((text, index) => {
      if (!MOJIBAKE.test(text)) return;
      const line = index + 1;
      findings.push({
        rule: id, key: `${path}:${line}`, value: 1, limit: 0, path, line,
        message: `${path}:${line}: this line holds UTF-8 text that was decoded as cp1252 and saved again (a capital A or an a with an accent before a euro sign or another symbol, where one character belongs). Restore the original character from the file's history (\`git log -p -- ${path}\`). Never write files through a shell redirect or PowerShell Set-Content, which change the encoding; use an editor or file tool that writes UTF-8. A file that must show such a sequence on purpose writes it as a unicode escape (backslash, u, four hex digits).`,
        severity: "fail", ratchet: false
      });
    });
  }
  return findings;
}
