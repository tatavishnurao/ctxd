# Tenant context audit

One page ([`tools/audit/`](../tools/audit/)) that takes a tenant's runbooks and an incident ticket and shows what ctxd would hand an on-call agent, and what it would leave out.

**ctxd selects evidence. It does not write an answer.** No model is called anywhere on this page.

## Run it

From the repository root, start a disposable in-memory API that allows the page's origin:

```bash
CTXD_STORAGE_BACKEND=memory CTXD_ENVIRONMENT=development CTXD_AUTH_MODE=none \
  CTXD_OTEL_ENABLED=false CTXD_CORS_ALLOW_ORIGINS='["http://127.0.0.1:8080"]' \
  uv run uvicorn ctxd.app.main:app --host 127.0.0.1 --port 8000
```

In a second terminal, serve the page (opening the file directly does not work):

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory tools/audit
```

Open <http://127.0.0.1:8080>. If a port is taken, pick another, put the page's exact origin in `CTXD_CORS_ALLOW_ORIGINS`, and set the API origin under **Connection** on the page. Restart the API between audits: it keeps documents until it exits, and it merges metadata on unchanged content, so a removed label survives a re-ingest.

## What it shows

| Stage | Content | Source |
|---|---|---|
| Documents | Source metadata parsed from each file, with the line or filename token that set it; editable before ingest | Computed in the page |
| Ingest | Each file's chunks with line ranges, estimated tokens and a short content hash | `POST /v1/documents` |
| Question | Ticket text, token budget, and how many chunks of this size could fit | Page |
| Ranked candidates | Every retrieved chunk in lexical rank order with cost and score | `POST /v1/query` |
| Packet and omitted | What was packed, what was skipped and why, and the server's warnings | `omitted_candidates`, `warnings`; budget left is computed in the page |
| What the agent receives | Candidate content as returned, with path, lines and hashes | `/v1/query`; hashes of chunks from ingest |
| Token ledger | Paste-everything, naive top-k by count, and the packet | Computed in the page |
| Tenant data separation | The same question as another tenant, each returned chunk ID checked against what each tenant ingested; an opt-in mismatched request | `/v1/query` |
| Export | The run as JSON or Markdown, with timestamp and ctxd version (`/openapi.json`) | Page |

Each question is sent twice: once with your budget, and once with a very large budget to obtain the text and score of omitted chunks. The page refuses to render if the two rankings disagree. No endpoint was added.

## Source metadata rules

Only `status`, `revision`, `version`, `effective_date` and `superseded_by` are sent.

- A front matter block (`---` on the first line) of `key: value` lines. Other keys are ignored. If the block is malformed, all of it is ignored and filename rules apply.
- Filename tokens, any case: `_ARCHIVED`, `_SUPERSEDED`, `_DEPRECATED`, `_OBSOLETE` set the matching `status`; `_OLD` sets `status: obsolete`; `_v2` sets `version: 2`.
- Front matter wins over the filename for the same key, and the page says so.

Supersession is **reported from source metadata, not verified**. A stale document with no label is not detected. A labelled one is flagged, not excluded.

## The synthetic sample

Everything under [`tools/audit/sample/`](../tools/audit/sample/) is invented: two tenants (`northline`, `globex`), five runbooks and notes, two tickets. The archived Northline runbook is written to be keyword-rich so that it outranks the current one on the raw ticket text.

[`manifest.json`](../tools/audit/sample/manifest.json) hand-labels the expected evidence for the Northline ticket. Only with that unmodified sample does the page show how many labelled items the packet holds, and the cheapest subset of retrieved chunks holding all of them. It is **an example, one fixture**, built to show a failure, and not a benchmark. Uploaded documents have no labels, so nothing like it is computed for them.

## What it does not show

- Whether an agent given this packet would answer correctly. Answer quality is not measured.
- Whether any source is true or current.
- Real tokenizer counts. Tokens are a word-and-punctuation estimate.
- Semantic or hybrid retrieval, and PostgreSQL. The page always asks for lexical mode against whatever the API runs; the instructions above use the in-memory store.
- Authentication. The page sends `x-tenant-id` and no credential, so it works only with `CTXD_AUTH_MODE=none` in development. The tenant data separation stage shows storage scoping and the header/body check, not access control.
- PDF or DOCX. Only `.md`, `.txt` and pasted text.

The page connects only to `127.0.0.1` or `localhost` (enforced by its content security policy). Exported audits contain document text; handle them as customer data.

## 90-second recording script

Start with a freshly restarted API and a 1366×768 window.

| Time | Do | Say |
|---|---|---|
| 0:00 | Show the header. | "This is a context audit for one tenant. ctxd selects evidence. It does not write an answer." |
| 0:08 | **Try the synthetic sample**. Scroll to the archived runbook. | "Synthetic corpus, two tenants. This file labels itself archived, and the page quotes the line." |
| 0:20 | **Ingest documents**. | "The files become chunks with line ranges and hashes. These come from the API." |
| 0:28 | **Run the question** at 600 tokens. Show the ranking. | "On the raw ticket, the archived runbook ranks first." |
| 0:40 | Show packet and omitted. | "The current runbook did not fit: 373 tokens, 315 left. A lower-ranked note got in. ctxd says both things." |
| 0:52 | Show the stale-source card, follow its link. | "Stale is the document's own claim, not a verdict. A reviewer decides." |
| 1:00 | Show the token ledger. | "Fewer tokens than pasting everything. That says nothing about answer quality. On this one labelled sample, the packet misses two of three expected items." |
| 1:12 | **Switch tenant and re-run**. | "Same question as the other tenant: none of Northline's chunks come back. This is data separation on a development instance, not a test of logins." |
| 1:22 | **Download audit (Markdown)**. | "Everything you saw, as a file you can attach to an onboarding ticket." |

The figures spoken at 0:40 and 1:00 are what the sample produced when this was written. Read them off the screen.
