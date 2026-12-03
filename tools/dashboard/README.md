# ctxd Context Observatory

The context explorer shows how ctxd assembles source-backed packets. The fictional Northline Components AP export failure is its runnable case study. A reviewer can read the source excerpts, compare two budgets, and inspect the warnings and inputs behind each result. The analyst decides whether the sources are relevant and what to do next.

## Start a fresh local demo

From the repository root, install the project's dependencies with `uv sync`. Start a new in-memory API in one terminal. This uses lexical retrieval for the demo and a hash embedding fixture for local startup.

```bash
CTXD_STORAGE_BACKEND=memory CTXD_EMBEDDING_PROVIDER=fake \
  CTXD_ENVIRONMENT=development CTXD_AUTH_MODE=none CTXD_OTEL_ENABLED=false \
  CTXD_CORS_ALLOW_ORIGINS='["http://127.0.0.1:8080"]' \
  uv run uvicorn ctxd.app.main:app --host 127.0.0.1 --port 8000
```

Once the startup log says the API is ready, open a second terminal in the repository root.

```bash
curl -fsS http://127.0.0.1:8000/ready
CTXD_URL=http://127.0.0.1:8000 bash tools/dashboard/seed_demo.sh erp
python3 -m http.server 8080 --bind 127.0.0.1 --directory tools/dashboard
```

Open [the local dashboard](http://127.0.0.1:8080). If a port is occupied, use a free loopback port and update the CORS origin, seed URL and **Request settings** field as applicable. Use the exact page origin you configured in CORS. Start with a fresh process if the selected API already holds other data.

The `erp` seed writes six fictional Markdown sources from `erp-docs/` to `ctxd-demo-e417` and queries budgets 600 and 80. Repeating the seed with unchanged files reuses the stored documents. Updating a fixture file replaces its content at the same tenant and source path. The script does not clear other documents or reset storage. The original `seed_demo.sh` invocation (or `seed_demo.sh legacy`) still writes the checkout fixture under `demo`.

## Walk through the incident

1. Open **Task**, then click **Run query** with the default lexical settings and 600 budget. The fixture returns six excerpts using 208 estimated tokens. Select the runbook and the change note under **Returned sources** to inspect each excerpt and its line range. The archived guidance and unrelated printer inventory also match the question.
2. Choose **80**, then click **Run query** again. This returns the runbook and the incident record, using 80 estimated tokens. The change note is absent from this packet. The API reports four budget omissions in aggregate.
3. Open **Compare** to see which returned chunks appear in each packet. Select a **Returned** cell to inspect the corresponding snapshot excerpt. Each response retains its submitted inputs, HTTP status and totals. The comparison flags differences in query, endpoint, tenant or mode.
4. For a warning, run at budget **1**. The server retrieves evidence, selects none and returns `top_candidate_dropped`. For a true empty result try the lexical query `zzqxvnmxyz`.
5. **View sample** in **Task** displays a built-in fictional excerpt without querying the API. **Method** contains ranking signals, packet metadata, request identifiers and documented metric names. Semantic and hybrid scores on the in-memory hash fixture are useful for API wiring checks.

Use Up and Down to move focus in the explorer and Enter to select. The pathway is an illustration. Its brief highlight follows a successful API response, and reduced motion disables the highlight and view fade.

The dashboard sends `POST /v1/query` with the submitted query, tenant, mode and budget. It sends the tenant header in development and uses the API's default top-k. Input edits clear the current packet. Cancel stops the browser from waiting, and late responses cannot replace a newer result. The comparison retains the two latest successful responses for the lifetime of the page. The browser stops waiting after 15 seconds. Backend work can continue independently.

A tenant field selects a development corpus by header. The authenticated incident CLI in `tools/demo/` is a separate credential-backed demonstration.

**Method** shows the estimated-token constraint and hybrid rank fusion. The equations are pre-rendered from LaTeX with KaTeX 0.16.9 into MathML. Browsers without MathML support show plain-language equations. Both presentations are bundled in the page.

The **Context window** shows token totals, selected chunks, aggregate budget omissions, and warnings from the current API response. Each filled bar segment represents one returned chunk in API order, scaled by its estimated cost against the response budget. The unfilled track represents unused capacity. Method’s latest packet diagnostics show the submitted request, reported retrieval type, and branch counts when available.

The mission path illustrates the architecture. A cyan signal acknowledges browser submission. The endpoint supplies no stage events, so an amber replay runs only after a successful response and has no timing meaning. The header Motion control pauses atmospheric and interaction animation. The operating system’s reduced-motion preference also applies.

Use the two packets to discuss what the next-stage assistant or operator would need to verify. The smaller packet leaves out the mapping-change record, while the larger packet includes the archived guidance and printer inventory. The contents are fictional and their interpretation is part of the demo, separate from the API’s aggregate omission count.

The procedural starfield and orbital paths are drawn locally. The bundled [Oswald display font](fonts/Oswald.ttf) is distributed under the [SIL Open Font License](fonts/OFL-Oswald.txt). The dashboard uses system fonts for body text and monospace controls.

The context window shows estimated tokens used, the maximum packet budget, and the submitted retrieval mode. A higher cap does not add excerpts by itself. In this isolated fixture all six chunks fit at both 400 and 600, using 208 estimated tokens. The modes can rank the same chunks differently. The default local setup uses a fake hash embedding fixture for semantic and hybrid requests.

A successful query opens its first returned excerpt. Use **All returned excerpts** or **Evidence** to inspect the packet order, or select another source in the navigation rail.

## Evaluate a context packet

Open **Fixture evaluation** after running the prefilled E417 question. The view
compares the current API response with human-authored labels in
`fixture-evaluation.json`. It uses the exact submitted question and tenant.
Each present requirement links to the selected excerpt and distinguishes the
labeled lines from the larger returned chunk. Run at 600 and 64 to see the
change in coverage and inspect the archived guidance. Sample mode and stale
responses carry no coverage. A response whose returned fixture provenance
disagrees with the manifest is unavailable for scoring.

From the repository root, with a fresh development API on loopback:

```bash
uv run python -m tools.dashboard.evaluate_fixture --api http://127.0.0.1:8000 \
  --seed --budgets 700 600 80 64 1 > /tmp/ctxd-fixture-results.json
uv run python -m tools.dashboard.compare_fixture \
  --budgets 700 600 80 64 1 > /tmp/ctxd-fixture-paired.json
```

The HTTP runner checks the manifest against local files before writing.
`--seed` upserts the six E417 documents and one calibration control into
`ctxd-demo-e417` and `ctxd-fixture-controls-v1`. `--seed-only` skips scoring.
A run without either flag reads the seeded tenant through `/v1/query`. Use a
disposable instance so existing documents cannot affect its ranking or ratios.
The `erp` shell seed still writes just the E417 tenant and now includes the
same source metadata annotations. Seed reruns update those fixture paths and
leave other paths alone.

The evaluator matches tenant-scoped document ID, source path, and normalized
document SHA-256. One returned chunk must contain the entire inclusive,
one-based line range and its whitespace-normalized literal text. This guards
against a chunk covering only part of an oversized line. Adjacent chunks are
scored individually. Each required item counts once when any alternative
matches. One chunk can cover several items. Duplicate excerpt locators and
text count once per span. Archive and distractor annotations are independent
and may overlap. Zero required items yields null coverage and null
all-required status. An empty packet cannot establish the version of unreturned
documents. Advance the fixture version and refresh document digests and exact
span labels if the corpus changes.

The packet runner records the actual response in API order, including token
estimates and warnings. It cannot establish why a named source is absent.
The older offline character-offset evaluator in `ctxd/app/evals/evidence.py`
remains available for frozen candidate pools. The line-based adapter uses the
packet contract and needs only selected excerpts. The browser reads the
bundled manifest and applies the same matching rules locally to its current
response. It does not read the runner's output files.

`compare_fixture` is an offline test on a fresh memory index. One lexical
retrieval supplies both production greedy and the existing experimental
`unique_source` packer for each task/budget pair. The latter selects at most
one fitting chunk per stable document identity, keeps BM25 order, and uses the
same token costs and budget. Ties inherit the retriever's chunk-ID tie-break.
There are no learned weights or label inputs. The fixture provides document
identities for every candidate. The E417 development tasks and the two authored controls (the calibration
manual and the lexical no-match case) use distinct tenants and sources. The
controls were written to exercise one behaviour each; they are not holdouts and
the author knew the alternative packer when writing them. Greedy remains the API
default; with one informative cell (CAL-29 at 700), this comparison cannot
support a preference either way.

### Source-supplied metadata

Send `status`, `revision` (or `version`), `effective_date`, and
`superseded_by` as ordinary document ingestion `metadata` keys. Selected
document candidates expose known non-null fields under
`metadata.source_metadata`. Clients can omit unknown fields or explicitly
supply a caller label such as `unknown`. The dashboard displays the fields
present in the response as **Source-supplied**. They do not affect ranking or
establish freshness. Avoid putting sensitive information in source metadata.

Reingesting the same normalized content patches supplied metadata keys while
retaining omitted source claims, chunk identities, and existing embeddings.
Explicit null clears a displayed claim. New content uses the metadata sent
with that replacement and reindexes the document. Existing PostgreSQL JSONB
columns store the metadata, so this change requires no migration.
