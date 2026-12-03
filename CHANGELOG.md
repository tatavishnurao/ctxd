# Changelog

## Unreleased

### Added

- Tenant context audit page (`tools/audit/`): ingest a tenant's `.md` / `.txt` runbooks, run an incident ticket, and inspect ranking, packet, omitted chunks, warnings, a token ledger and a tenant data separation check; export as JSON or Markdown. Includes a client-side source metadata parser, a synthetic two-tenant sample with labelled expected evidence, and `docs/AUDIT_DEMO.md`. No API changes.
- A test that locks the `/v1/documents` and `/v1/query` response keys the audit page reads.
- `warnings: ["top_candidate_dropped"]` when the token budget drops the top-ranked candidate, including when the packet ends up empty. Previously only `dropped_due_to_budget` recorded this, so a packet could lose its best evidence with no warning.
- `metadata.omitted_candidates`: every candidate the assembler skipped, with rank, source id, path, line range and token cost (no content). Previously only a count was reported.
- `warnings: ["higher_ranked_skipped"]` when a lower-ranked chunk was packed while a higher-ranked one was skipped for size (greedy skip-and-continue can let a cheap archived chunk displace the incident that matched better).
- `warnings: ["superseded_source_selected"]` when a selected chunk's own source metadata says it is archived, superseded or has `superseded_by`. ctxd reports the claim; it does not decide whether it is true.

### Fixed

- Caller-supplied document metadata can no longer overwrite chunk provenance keys (`start_line`, `document_id`, `chunk_id`, `content_hash`, ...).
- Fixture evaluator and dashboard now share one explicit whitespace class; they previously disagreed on U+0085, U+001C-U+001F and U+FEFF.

### Changed

- Fixture partition `holdout` is now `control`: those two cases are authored controls, not held-out data.

## 0.1.0

First versioned release. It contains breaking API changes relative to the pre-release `main`.

### Breaking

- **Packet fields removed.** `ContextCandidate.rerank_score`, `dependency_score`, `redundancy_score` and `recency`, and `ContextPacket.compression_ratio`, are gone. They were never computed and were always reported as `0.0`. A packet now carries only signals it computed.
- **`retrieval_type` now means "what ran".** `metadata.retrieval_type` names the branches that actually returned candidates (`hybrid`, `lexical`, `semantic` or `none`). It used to echo the requested mode. The requested mode is now in `metadata.requested_mode`, and per-branch counts are in `metadata.branch_candidate_counts`.
- **`retrieval_mode` is optional, with a server default.** A `QueryRequest` without `retrieval_mode` uses the server's default (`CTXD_DEFAULT_RETRIEVAL_MODE`), which is **lexical**. Previously the field defaulted to lexical in the request model. Callers that need hybrid or semantic must ask for it.
- **Tenant comes from credentials outside development.** With `CTXD_ENVIRONMENT` other than `development`, the server refuses to start without `CTXD_AUTH_MODE=api_key` or `jwt`, and the tenant is derived from the verified credential. An `x-tenant-id` header that disagrees with it is rejected with 403. The unauthenticated header mode is development-only.
- **`/metrics` is an operator endpoint.** With authentication enabled it requires `CTXD_AUTH_OPERATOR_TOKEN`, and is disabled (403) when no operator token is set.
- **Fail-loud configuration.** PostgreSQL with fake embeddings is refused unless `CTXD_ALLOW_FAKE_EMBEDDINGS=true`.

### Added

- `/ready` probe for storage and the embedding model (503 when not ready).
- Request deadline, ingest size limit (413), and explicit 503 responses for storage and embedding failures.
- Re-embedding on embedding-version change. Packets carry `warnings: ["embedding_version_mismatch"]` and stale-chunk counts when the semantic branch is short because chunks were embedded under another version. `SemanticIndexStatistics.stale_chunks` exposes the same count.
- Metrics are labeled by route template, never the raw path.
- BEIR evaluation harness (`benchmarks/beir_eval.py`) run through the production retrievers. See `docs/BEIR_EVAL.md`.

### Decision

- The server default retrieval mode is lexical (BM25), whatever embedding provider is configured. On BEIR, hybrid RRF gained Recall@100 but lost nDCG@10 on SciFact (−0.059, 95% CI [−0.094, −0.026]) and tied on NFCorpus. That finding is for Model2Vec (static embedding) on two BM25-friendly corpora; it is provisional, not a claim that dense retrieval is useless. Hybrid stays a supported mode.
