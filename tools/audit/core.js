"use strict";
/* Pure computations behind the audit page. Anything the page shows that is not read
 * straight from an API response is computed here. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AuditCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // Mirror ctxd.app.ingestion.chunking.ApproximateTokenCounter: Python \w+|[^\w\s].
  const TOKEN = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_\t-\r\u001c- \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/gu;
  // Mirror normalize_whitespace in ctxd/app/evals/packet.py.
  const WHITESPACE = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/gu;
  // Mirror _SUPERSEDED_STATUSES in ctxd/app/context/assembler.py.
  const SUPERSEDED = new Set(["archived", "superseded", "deprecated", "obsolete", "retired"]);
  const ORACLE_LIMIT = 16;

  const countTokens = (value) => (value.match(TOKEN) ?? []).length;
  const normalize = (value) => value.replace(WHITESPACE, " ").replace(/^ +| +$/g, "");
  const shortHash = (value) => (typeof value === "string" ? value.slice(0, 10) : "none");
  const sum = (items) => items.reduce((total, item) => total + item.token_cost, 0);

  function claimsSuperseded(claims) {
    if (!claims) return false;
    const status = claims.status;
    return Boolean(claims.superseded_by) ||
      (typeof status === "string" && SUPERSEDED.has(status.trim().toLowerCase()));
  }

  /* `reference` is the same query with a budget large enough to keep every retrieved
   * chunk; it supplies text and score for the chunks the real packet omitted. */
  function rankedList(packet, reference) {
    const all = reference.candidates;
    const meta = packet.metadata;
    const omitted = new Map(meta.omitted_candidates.map((entry) => [entry.rank, entry]));
    const stale = () => new Error(
      "The two queries disagree about the ranking. The corpus changed between them; run the question again.");
    if (all.length !== meta.retrieved_candidate_count ||
        reference.metadata.omitted_candidates.length) throw stale();
    let next = 0;
    let used = 0;
    const rows = all.map((candidate, index) => {
      const rank = index + 1;
      const skip = omitted.get(rank);
      if (skip) {
        if (skip.source_id !== candidate.source_id) throw stale();
        return { rank, candidate, selected: false, left: packet.token_budget - used };
      }
      const chosen = packet.candidates[next++];
      if (!chosen || chosen.source_id !== candidate.source_id) throw stale();
      used += chosen.token_cost;
      return { rank, candidate: chosen, selected: true, left: packet.token_budget - used };
    });
    if (next !== packet.candidates.length || used !== packet.context_tokens) throw stale();
    return rows;
  }

  const skipReason = (row) => `skipped: ${row.candidate.token_cost} > ${row.left} left`;

  function naiveTopK(rows, k, budget) {
    const taken = rows.slice(0, k).map((row) => row.candidate);
    return { k: taken.length, tokens: sum(taken), overBudget: Math.max(0, sum(taken) - budget) };
  }

  function isolationCheck(candidates, otherTenantIds, auditedTenantIds) {
    const ids = candidates.map((candidate) => candidate.source_id);
    return {
      returned: ids.length,
      crossTenant: ids.filter((id) => auditedTenantIds.has(id)),
      unknown: ids.filter((id) => !otherTenantIds.has(id) && !auditedTenantIds.has(id)),
    };
  }

  /* Mirrors ctxd.app.evals.packet.evaluate_packet: an item is covered only when one
   * returned chunk of the same document revision contains a whole labelled span. */
  function coveredItems(manifest, task, candidates) {
    const documents = new Map(manifest.documents
      .filter((doc) => doc.tenant_id === task.tenant_id).map((doc) => [doc.source_path, doc]));
    const chunks = [];
    for (const candidate of candidates) {
      const meta = candidate.metadata;
      const doc = documents.get(meta.source_path);
      if (!doc) continue;
      if (meta.document_id !== doc.document_id || meta.document_content_hash !== doc.content_hash) {
        throw new Error(`${meta.source_path} differs from the labelled sample revision.`);
      }
      chunks.push({ path: meta.source_path, first: meta.start_line, last: meta.end_line,
        text: normalize(candidate.content) });
    }
    return task.required.filter((item) => item.alternatives.some((span) => chunks.some((chunk) =>
      chunk.path === span.source_path && chunk.first <= span.start_line &&
      span.end_line <= chunk.last && chunk.text.includes(span.text)))).map((item) => item.item_id);
  }

  /* Cheapest subset of the retrieved chunks that covers every labelled item. */
  function oracle(manifest, task, candidates) {
    if (!task.required.length || candidates.length > ORACLE_LIMIT) return null;
    let best = null;
    for (let mask = 1; mask < 2 ** candidates.length; mask += 1) {
      const subset = candidates.filter((_, index) => mask & (1 << index));
      const tokens = sum(subset);
      if (best && tokens >= best.tokens) continue;
      if (coveredItems(manifest, task, subset).length === task.required.length) {
        best = { tokens, ids: subset.map((candidate) => candidate.source_id) };
      }
    }
    return best;
  }

  function fenced(value) {
    const longest = Math.max(2, ...(value.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(longest + 1);
    return `${fence}text\n${value}\n${fence}`;
  }
  const cell = (value) => String(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|")
    .replace(/[\r\n]+/g, " ").replace(/</g, "&lt;");

  function table(head, rows) {
    return [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`,
      ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`)].join("\n");
  }

  const where = (item) => `${item.source_path}:${item.start_line}-${item.end_line}`;

  function auditMarkdown(audit) {
    const out = [
      "# Tenant context audit",
      "ctxd selects evidence. It does not write an answer.",
      `- Generated: ${audit.generated_at}\n- ctxd version: ${audit.ctxd_version}\n` +
        `- API: ${audit.api}\n- Tenant: ${cell(audit.tenant)}\n- Corpus: ${audit.corpus}\n` +
        `- Retrieval mode: ${audit.retrieval_mode}, top_k ${audit.top_k}, budget ${audit.packet.token_budget}`,
      "Supersession labels are reported from source metadata, not verified. Token counts are " +
        "estimates. Answer quality is not measured.",
      "## Documents",
      table(["Tenant", "File", "Metadata sent", "Rules (quoted)", "Chunks"], audit.documents.map((doc) => [
        doc.tenant, doc.source_path, JSON.stringify(doc.metadata),
        doc.rules.map((rule) => `${rule.source}: ${rule.quote}`).join("; ") || "none",
        doc.chunks.length])),
      ...audit.documents.flatMap((doc) => doc.notes.map((note) => `- ${cell(doc.source_path)}: ${cell(note)}`)),
      "## Question", fenced(audit.question),
      "## Ranked candidates",
      table(["Rank", "Source", "Tokens", "Score", "Outcome"], audit.ranked.map((row) => [
        row.rank, where(row), row.token_cost, row.relevance_score.toFixed(3), row.outcome])),
      "## Packet", `${audit.packet.context_tokens} of ${audit.packet.token_budget} estimated tokens.`,
      ...audit.packet.candidates.flatMap((candidate) => [fenced(candidate.content),
        cell(`${where(candidate.metadata)} · chunk ${shortHash(candidate.chunk_hash)} · ` +
          `document ${shortHash(candidate.metadata.document_content_hash)}`)]),
      "## Omitted",
      audit.omitted.length ? table(["Rank", "Source", "Tokens", "Reason"], audit.omitted.map((entry) => [
        entry.rank, where(entry), entry.token_cost, entry.reason])) : "Nothing was omitted.",
      "## Warnings",
      audit.warnings.length ? audit.warnings.map((warning) => `- \`${warning.code}\`: ` +
        warning.evidence.map(cell).join("; ")).join("\n") : "The server returned no warnings.",
      "## Token ledger",
      table(["Measure", "Estimated tokens"], [
        ["Paste everything (tenant corpus)", audit.ledger.paste_everything_tokens],
        [`Naive top ${audit.ledger.naive.k} by count`, audit.ledger.naive.tokens],
        ["ctxd whole-chunk packet", audit.ledger.packet_tokens]]),
      "## Tenant data separation",
      audit.isolation ? `Re-run as ${cell(audit.isolation.tenant)}: chunks returned ${audit.isolation.returned}, ${audit.isolation.cross_tenant.length} from ${cell(audit.tenant)}, ` +
        `${audit.isolation.unknown.length} not ingested in this session. Mismatched request: ` +
        (audit.isolation.mismatch ? `HTTP ${audit.isolation.mismatch.status} ${cell(audit.isolation.mismatch.detail)}`
          : "not sent.") : "Not run.",
    ];
    if (audit.example_oracle) {
      out.push("## Labelled sample: example, one fixture",
        `Cheapest retrieved chunks covering the hand-labelled evidence: ${audit.example_oracle.tokens} ` +
        `tokens. This packet: ${audit.packet.context_tokens} tokens, covering ` +
        `${audit.example_oracle.covered} of ${audit.example_oracle.required} items. Not a benchmark.`);
    }
    return `${out.join("\n\n")}\n`;
  }

  return { ORACLE_LIMIT, countTokens, normalize, shortHash, claimsSuperseded, rankedList, skipReason,
    naiveTopK, isolationCheck, coveredItems, oracle, auditMarkdown };
});
