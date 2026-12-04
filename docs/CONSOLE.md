# Console

A browser page that runs documents through ctxd and shows every estimated token as a dot: split into chunks, ranked by the chosen algorithm, then packed under a token budget.

## Run it

Start a disposable API with CORS open to the page origin, then serve `tools/` and open `console/index.html`:

```
CTXD_OTEL_ENABLED=false CTXD_CORS_ALLOW_ORIGINS='["http://127.0.0.1:8772"]' \
  uv run uvicorn ctxd.app.main:app --port 8771
python3 -m http.server 8772 --bind 127.0.0.1 --directory tools
```

The CORS value must be a JSON list, quoted as shown. Open <http://127.0.0.1:8772/console/>. This page is separate from `tools/dashboard` and `tools/audit`; serving `tools/` as above also exposes them at `/dashboard/` and `/audit/`.

In Load, choose **Live ctxd API** and set the API origin (the page defaults to port 8000). For semantic and hybrid, start the API with `CTXD_EMBEDDING_PROVIDER=model2vec`; the default `fake` provider is a hash test double and the page labels it so.

## What it does

- Load `.md`, `.txt` and `.pdf` files into tenants. PDF text is extracted in the browser with pdf.js (loaded from jsDelivr, pinned; `?pdfjs=/path/` overrides for offline use). ctxd receives text only.
- An architecture strip shows the components a step uses (Upload, Chunker, Token cost, Index, Query, Tenant gate, Retriever, Packer, Packet); a dot slides to the current one. It is a map of `ctxd/app`, not a live trace of requests.
- Ask one question and run lexical (BM25), semantic (cosine) and hybrid (reciprocal rank fusion, k=60).
- "Run all three" runs every algorithm on one question; "Run <algorithm> only" runs the selected one. Each run records its tenant, question, top-k and corpus. Compare only uses runs that match the current ones; the rest are marked stale, with a re-run button.
- Rank draws the retrieval stages and one bar per ranked chunk (score, token cost, packed or skipped at the current budget).
- The budget slider previews greedy whole-chunk packing in the browser and, on release, checks it against the server's packet. The status reads `server-verified` or `MISMATCH`.
- Compare shows the three packets at one budget. Isolate asks a tenant's question as another tenant and sends a mismatched header and body. Export writes JSON or Markdown.

## Limits

- Fewer tokens is not better answers; quality is not measured.
- Token counts are ctxd's estimate (words and punctuation marks), not a model tokenizer's.
- `superseded_source_selected` comes from labels in the source's own text or filename; ctxd does not verify them.
- In development mode the tenant header is trusted. This shows data separation in retrieval, not access control.
- `?source=recorded` replays `sample-run.js`, a recording of a real run on a synthetic corpus. `build_single.py` inlines the page into one file in that mode.
