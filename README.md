<p align="center">
  <img src="docs/assets/ctxd-logo.svg" alt="ctxd — Context Runtime" width="620" />
</p>

<div align="center">

# ctxd

### Context Runtime

**Turns a large, messy information space into the smallest _trustworthy_ context packet an AI task actually needs.**

Retrieval, evidence selection, provenance, and token-budgeted assembly — before inference, behind one API.

![status](https://img.shields.io/badge/status-v0.1-blue.svg)
![python](https://img.shields.io/badge/python-3.13%2B-3776AB.svg?logo=python&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-336791.svg?logo=postgresql&logoColor=white)

</div>

---

## See it

One on-call question, two token budgets, two tenants. [`examples/demo/demo.sh`](examples/demo/demo.sh) against a running ctxd (`docker compose up`, or bare `uv run uvicorn ctxd.app.main:app`, since the default lexical mode does not use embeddings):

```text
▸ acme asks "why did checkout p99 spike?" with a 2000-token budget
  ✓ postmortem-2026-09.md:1-13  99 tok  bm25 2.61
  ✓ checkout-latency.md:1-13  109 tok  bm25 1.6
  ✓ postgres-pool.md:1-7  60 tok  bm25 0.44
  ✓ cart-cache.md:1-7  76 tok  bm25 0.38
  ✓ deploys.md:1-3  42 tok  bm25 0.11
  tokens 386 / 2000 budget · 5 of 5 chunks kept · lexical

▸ same question, 110-token budget
  ✓ postmortem-2026-09.md:1-13  99 tok  bm25 2.61
  tokens 99 / 110 budget · 1 of 5 chunks kept · 4 dropped whole, none truncated · lexical

▸ same question as tenant billing
  ✓ other-tenant.md:1-3  24 tok  bm25 0.29
  tokens 24 / 2000 budget · 1 of 1 chunks kept · lexical
```

Every chunk carries its source and line range, the budget is never exceeded and never met by cutting a chunk, and tenant `billing` never sees `acme`'s runbooks. The corpus is a synthetic set of runbooks in [`examples/demo/corpus/`](examples/demo/corpus/).

---

## What is ctxd?

An agent can reach millions of pieces of information; the model it calls can only receive a small slice. **ctxd decides the slice** — what to retrieve, what to keep, what to drop, how to spend a token budget — and returns a single, auditable `ContextPacket`.

It is deliberately **not** a model runtime. ctxd answers _"give me the best context for this request"_ and stops at the packet boundary. The difference from ordinary RAG isn't better recall — it's a packet you can trust: it never reports a signal it didn't compute, and it degrades loudly rather than silently.

```text
query · tenant · budget  ──►  ctxd  ──►  ContextPacket  ──►  your agent / model
```

## Status

ctxd is **v0.1** — a tested, authenticated baseline, not a finished product.

- Tenant-scoped retrieval over text / Markdown, on PostgreSQL + pgvector.
- Lexical (BM25), semantic (Model2Vec), and hybrid (RRF) modes through one API.
- Token-budgeted, no-truncation context assembly into an observable `ContextPacket`.
- API-key / JWT auth, deny-by-default outside development.

The default mode is **lexical**: on the one real-text evaluation ctxd has, hybrid didn't improve top-of-ranking quality (see [Evaluation](#evaluation)). Out of scope for v0.1: reranking, approximate search, and anything past the packet — inference, routing, tools.

## Architecture

```text
   documents ──►  PostgreSQL + pgvector   (BM25 stats · vectors · provenance)
                        ▲
   Request  (query · tenant · budget · mode)
       │
   ┌───┴──────────── ctxd runtime ───────────────┐
   │  Retrieve   BM25  +  dense semantic           │
   │  Fuse       deterministic RRF                 │
   │  Select     whole chunks · provenance         │
   │  Budget     token-bounded assembly            │
   └──────────────────┬─────────────────────────────┘
                      ▼
                ContextPacket   ┄┄►  agent / model  (out of scope)
```

Design invariants: determinism, provenance integrity, truth-in-labeling, schema-enforced tenant isolation, bounded failure. One known gap: the request deadline bounds the response, not hybrid's background work ([#9](https://github.com/tatavishnurao/ctxd/issues/9)).

## Quick start

Docker Compose brings up the real stack — PostgreSQL + pgvector, the pinned Model2Vec model, migrations applied, API on `localhost:8000`:

```bash
git clone https://github.com/tatavishnurao/ctxd.git
cd ctxd
docker compose up --build
```

```bash
# ingest
curl -s localhost:8000/v1/documents -H 'content-type: application/json' -H 'x-tenant-id: acme' \
  -d '{"tenant_id":"acme","source_path":"cache.md","source_type":"markdown",
       "content":"# Cache\n\nThe cache evicts entries under memory pressure."}'

# query → ContextPacket
curl -s localhost:8000/v1/query -H 'content-type: application/json' -H 'x-tenant-id: acme' \
  -d '{"tenant_id":"acme","query":"how does the cache free memory?","max_context_tokens":2000}'
```

The first boot builds the image and downloads the model (about 1.5 minutes measured); run the curls in a second terminal once `curl localhost:8000/ready` returns 200.

The response is a `ContextPacket`: the selected candidates with provenance, the tokens used against the budget, and a `retrieval_type` naming what actually ran.

> In development the tenant is trusted from `x-tenant-id`. Outside development, real authentication is required.

To watch a query move through retrieval and the budget cut in a browser, see the [context packet inspector](tools/dashboard/README.md). To audit one tenant's runbooks against a ticket, see the [tenant context audit](docs/AUDIT_DEMO.md). For a step-by-step view with uploads, three algorithms and a verified budget slider, see the [console](docs/CONSOLE.md).

## Configuration

Environment variables, `CTXD_` prefix (or a `.env` file), validated at startup.

| Variable | Default | Notes |
|---|---|---|
| `CTXD_ENVIRONMENT` | `development` | Any other value enforces authentication. |
| `CTXD_STORAGE_BACKEND` | `memory` | `memory` or `postgres`. |
| `CTXD_DATABASE_URL` | local dev DSN | Set it for any real `postgres` deployment. |
| `CTXD_EMBEDDING_PROVIDER` | `fake` | `fake` (dev only) or `model2vec`. |
| `CTXD_DEFAULT_RETRIEVAL_MODE` | `lexical` | `lexical` · `semantic` · `hybrid`. |
| `CTXD_AUTH_MODE` | `none` | `none` (dev only) · `api_key` · `jwt`. |

Auth adds `CTXD_AUTH_API_KEYS` / `CTXD_AUTH_JWT_SECRET` and an operator token for `/metrics`. Without Docker: `uv sync`, set `CTXD_STORAGE_BACKEND=postgres`, `CTXD_EMBEDDING_PROVIDER=model2vec` and `CTXD_DATABASE_URL` (a pgvector Postgres), run `uv run alembic upgrade head`, then `uv run uvicorn ctxd.app.main:app`. Setting only the URL leaves the in-memory store and fake embeddings in place.

## API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/documents` | Ingest / replace a document. |
| `POST` | `/v1/query` | Retrieve, select, assemble a `ContextPacket`. |
| `GET` | `/v1/index/statistics`, `/v1/index/semantic-statistics` | Per-tenant corpus stats. |
| `GET` | `/health`, `/ready` | Liveness / readiness. |
| `GET` | `/metrics` | Prometheus (operator-token gated when auth is on). |

## Evaluation

Run through the shipped code on public BEIR datasets, nothing tuned. BM25 lands within about 0.02 of the published baseline on both datasets, so the harness is sound. Full protocol and intervals: [docs/BEIR_EVAL.md](docs/BEIR_EVAL.md).

| Dataset | nDCG@10 (lexical) | nDCG@10 (hybrid) | Δ recall@100 (hybrid − lexical) |
|---|---|---|---|
| SciFact | **0.662** _(published 0.665)_ | 0.603 | +0.069 |
| NFCorpus | 0.309 _(published 0.325)_ | 0.308 | +0.033 |

A `ContextPacket` is the top of the ranking cut to a budget, so nDCG@10 is what matters — and hybrid didn't help there, so lexical is the default. Caveat: one static embedding model on two BM25-friendly corpora; provisional, not a claim that dense retrieval is weak.

## Limitations

- **Approximate token counts.** Budgets use a regex counter (`\w+|[^\w\s]`), not a model tokenizer, so a packet's real token count for a given LLM will differ.
- **Text and Markdown only.** `source_type` is `text` or `markdown`; there is no PDF, HTML or code-aware ingestion.
- **Content is copied, not federated.** Ingested text is stored in PostgreSQL (or memory); ctxd does not query sources in place or track upstream changes.
- **Tenant-level isolation only.** There are no per-document or per-user permissions inside a tenant.
- **No reranker.** Reranking was evaluated offline and is not wired into the request path.
- **Lexical is the default for a reason.** On nDCG@10, hybrid trails lexical on SciFact (−0.059) and ties on NFCorpus (see [Evaluation](#evaluation)).
- **No answer generation.** `/v1/query` returns the `ContextPacket` with a placeholder `answer`: `"Inference is not implemented yet."`
- **Exact vector search.** pgvector search is exact (no HNSW/IVF index), so semantic query cost grows with the corpus.
- **Bare `uvicorn` uses fake embeddings.** Without `CTXD_EMBEDDING_PROVIDER=model2vec` the server uses a hash-based fixture embedder, so semantic and hybrid results are not meaningful; use the Docker stack to judge their quality.

## Limits

The [tenant context audit](docs/AUDIT_DEMO.md) shows what ctxd would hand an on-call agent for one ticket. Read it with these limits:

- The bundled corpus is synthetic.
- Supersession is a claim reported from source metadata, not verified.
- Token counts are estimates.
- Answer quality is not measured.
- PostgreSQL and semantic or hybrid modes are not exercised by the page.
- Authentication is not tested. The page shows tenant data separation on a development instance, which trusts the `x-tenant-id` header.

## Development

```bash
uv sync --all-groups
uv run ruff check . && uv run ruff format --check . && uv run mypy

# Full suite: needs a migrated pgvector test database (tests TRUNCATE it) and the real model.
export CTXD_DATABASE_URL=postgresql://ctxd:ctxd@localhost:5432/ctxd_test
export CTXD_TEST_DATABASE_URL=$CTXD_DATABASE_URL CTXD_RUN_MODEL2VEC=1
uv run alembic upgrade head
uv run pytest

uv run pytest -m "not postgres"   # fast subset, no database
```

Without those variables the Postgres and Model2Vec tests skip. CI runs the full suite against `pgvector/pgvector:pg17` with the real model, migrates down and back up, and gates on `ruff check`, `ruff format --check` and mypy.

## Roadmap

- The request deadline bounds the response, not hybrid's background threads ([#9](https://github.com/tatavishnurao/ctxd/issues/9)).
- The container image isn't yet built from `uv.lock` ([#10](https://github.com/tatavishnurao/ctxd/issues/10)).
- **Evidence-aware selection is unmeasured** — BEIR judges documents, not spans. A span-annotated evaluation (HotpotQA / MuSiQue) is the next real step ([#11](https://github.com/tatavishnurao/ctxd/issues/11)).

## License

MIT — see [LICENSE](LICENSE).
