"use strict";
/* Source metadata parser. Pure; never throws on bad input.
 * Front matter wins per key; filename tokens fill the keys front matter did not set.
 * Every value carries the rule that produced it and the text it was read from. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AuditParser = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // Mirrors SOURCE_METADATA_KEYS in ctxd/app/models/domain.py (tests keep them in step).
  const SOURCE_METADATA_KEYS = Object.freeze(
    ["status", "revision", "version", "effective_date", "superseded_by"]);
  const STATUS_TOKENS = Object.freeze({
    archived: "archived", superseded: "superseded", deprecated: "deprecated",
    obsolete: "obsolete", old: "obsolete",
  });
  // A token must end at a delimiter, so "_older" or "_vendor" never match.
  const TOKEN = /_(archived|superseded|deprecated|obsolete|old|v(\d+(?:\.\d+)*))(?=$|[_\-. ()[\]])/giu;

  const text = (value) => (typeof value === "string" ? value : "");

  function unquote(raw) {
    const value = raw.trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      const end = value.indexOf(quote, 1);
      if (end < 0 || !/^\s*(#.*)?$/u.test(value.slice(end + 1))) return null;
      return value.slice(1, end);
    }
    return value.replace(/\s+#.*$/u, "");
  }

  function frontMatter(content) {
    const lines = text(content).replace(/^\ufeff/u, "").split(/\r\n|\r|\n/u);
    if (lines[0].trimEnd() !== "---") return { state: "none", entries: [] };
    const bad = (reason) => ({ state: "malformed", reason, entries: [] });
    const entries = [];
    const seen = new Set();
    let openKey = null; // a key with no value may be followed by an indented block or list
    for (let index = 1; index < lines.length; index += 1) {
      const line = lines[index];
      if (line.trimEnd() === "---") return { state: "ok", entries };
      if (!line.trim() || line.trimStart().startsWith("#")) continue;
      if (openKey !== null && /^(\s+\S|-\s)/u.test(line)) {
        if (SOURCE_METADATA_KEYS.includes(openKey)) return bad(`"${openKey}" must be a single value`);
        continue;
      }
      const match = /^([A-Za-z0-9_.-]+)\s*:(?:\s+(.*))?$/u.exec(line.trimEnd());
      if (!match) return bad(`line ${index + 1} is not "key: value"`);
      const key = match[1].toLowerCase();
      const raw = match[2] ?? "";
      openKey = raw.trim() ? null : key;
      if (!SOURCE_METADATA_KEYS.includes(key)) continue;
      if (seen.has(key)) return bad(`"${key}" appears twice`);
      seen.add(key);
      const value = unquote(raw);
      if (value === null) return bad(`line ${index + 1} has an unterminated quote`);
      if (/^[[{|>&*]/u.test(raw.trim())) return bad(`"${key}" must be a plain value`);
      if (!value.trim() || /^(null|~)$/iu.test(value.trim())) continue;
      entries.push({ key, value: value.trim(), quote: line.trim(), line: index + 1 });
    }
    return bad("no closing --- line");
  }

  function filenameClaims(filename) {
    const base = text(filename).split(/[/\\]/u).pop() ?? "";
    const stem = base.replace(/\.(md|txt)$/iu, "");
    const claims = [];
    for (const match of stem.matchAll(TOKEN)) {
      const [quote, word, number] = match;
      claims.push(number === undefined
        ? { key: "status", value: STATUS_TOKENS[word.toLowerCase()], quote }
        : { key: "version", value: number, quote });
    }
    return claims;
  }

  function parseMetadata(filename, content) {
    const metadata = {};
    const rules = [];
    const notes = [];
    const front = frontMatter(content);
    if (front.state === "malformed") {
      notes.push(`Front matter ignored (${front.reason}); filename rules used.`);
    }
    for (const entry of front.entries) {
      metadata[entry.key] = entry.value;
      rules.push({ ...entry, source: "front_matter" });
    }
    for (const claim of filenameClaims(filename)) {
      if (Object.hasOwn(metadata, claim.key)) {
        if (metadata[claim.key] !== claim.value) {
          const winner = rules.find((rule) => rule.key === claim.key);
          notes.push(`Filename token "${claim.quote}" not applied: "${winner.quote}" already set ${claim.key}.`);
        }
        continue;
      }
      metadata[claim.key] = claim.value;
      rules.push({ ...claim, source: "filename", line: null });
    }
    return { metadata, rules, notes, frontMatter: front.state };
  }

  return { SOURCE_METADATA_KEYS, parseMetadata };
});
