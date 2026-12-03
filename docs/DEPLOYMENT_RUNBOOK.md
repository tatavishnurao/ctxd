# Deployment runbook (single tenant group, PostgreSQL)

Audience: an engineer standing ctxd up for a customer's incident-support team. Everything here is checked against this repository; items marked **unverified** have not been run in CI.

## 1. Choose the configuration

| Setting | Value | Why |
|---|---|---|
| `CTXD_ENVIRONMENT` | `production` | Refuses to start without authentication. |
| `CTXD_AUTH_MODE` | `api_key` or `jwt` | Tenant is derived from the credential, never from `x-tenant-id`. |
| `CTXD_AUTH_API_KEYS` / `CTXD_AUTH_JWT_SECRET` | one key per tenant | Rotate by redeploying with both old and new keys. |
| `CTXD_AUTH_OPERATOR_TOKEN` | set | Required for `/metrics`; without it `/metrics` returns 403. |
| `CTXD_EMBEDDING_PROVIDER` | `model2vec` | Fake embeddings are fixtures; PostgreSQL refuses them unless explicitly allowed. |
| `CTXD_DEFAULT_RETRIEVAL_MODE` | `lexical` | The tested default. Hybrid is opt-in per request. |

## 2. Bring it up

1. `docker compose up -d` (PostgreSQL + ctxd), or point ctxd at an existing PostgreSQL with pgvector.
2. Run migrations: `alembic upgrade head`.
3. Check `GET /health` (liveness) and `GET /ready` (probes storage and the embedding model). The image runs as a non-root user and has a container health check on `/health`.

## 3. Load a tenant's knowledge

Ingest with `POST /v1/documents` using that tenant's key. Pass source claims as metadata (`status`, `revision`, `version`, `effective_date`, `superseded_by`). ctxd stores and returns these claims; it does not verify them.

## 4. Smoke test before handover

1. Query with a generous budget; confirm the expected source is in `context.candidates`.
2. Query the same question with a deliberately small budget. Read `metadata.omitted_candidates` and `metadata.warnings`.
3. Query as a different tenant; confirm nothing from the first tenant is returned.
4. Confirm `/metrics` is 403 without the operator token.

## 5. Tenant onboarding audit

Before handover, walk one real or representative ticket through the [tenant context audit](AUDIT_DEMO.md) with the customer's support lead.

The page sends no credential, so run it against a **separate, disposable development instance** on your own machine, never against the production deployment. Use only documents you are permitted to copy there, and restart the instance afterwards.

1. Add the tenant, drop in its `.md` / `.txt` runbooks, and check every quoted metadata rule. Fix labels at the source where you can; edits made in the page are recorded as operator edits and must be repeated in the production ingest.
2. Add a second tenant with at least one overlapping document, so the tenant data separation stage has something that could leak.
3. Ingest, paste the ticket, and run it at the budget the customer's agent will actually have.
4. With the support lead, read the omitted list and every warning. Record which omitted chunk, if any, they would have needed.
5. Run the tenant data separation stage and send the mismatched request; expect no cross-tenant chunk and HTTP 403.
6. Download the Markdown audit and attach it to the onboarding record. It contains document text.

The audit does not replace section 4: authentication, PostgreSQL and `/metrics` protection are checked on the real deployment.

## 6. Reading the warnings

| Warning | Meaning | Action |
|---|---|---|
| `top_candidate_dropped` | The best-ranked chunk did not fit the budget. | Raise the budget or split the source into smaller chunks. |
| `higher_ranked_skipped` | A cheaper, lower-ranked chunk was packed while a better-ranked one was skipped. | Check `omitted_candidates`; the answer may rest on weaker evidence. |
| `superseded_source_selected` | A selected chunk's metadata claims it is archived or superseded. | Treat as a stale-evidence flag for the reviewer. |

## 7. Known limits (tell the customer)

- Token counts are an approximation, not the model's tokenizer.
- Retrieval quality on the customer's own corpus is **unmeasured** until a task set is written with them. The bundled fixture is fictional and constructed.
- Postgres concurrency and semantic/hybrid modes are exercised by the integration tests only when a database and model are available.
- ctxd returns evidence. It does not generate answers or decide that a source is current.

## 8. Rollback

Ingestion is additive and keyed by document; re-ingesting the same content is a no-op. To roll back a release, redeploy the previous image; migrations are forward-only, so take a database snapshot before `alembic upgrade head`.
