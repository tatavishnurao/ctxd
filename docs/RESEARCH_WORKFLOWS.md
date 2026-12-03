# Research-workflow evaluation

A small labelled fixture that measures **how much of the needed evidence survives each token budget**, for lexical, semantic and hybrid retrieval.

- **Fixture:** `evals/research_workflows/` — 20 synthetic lab documents (1,536 estimated tokens, one chunk each) for tenant `lab-alpha`, 2 for `lab-beta`, and four workflows: reproduce a result, related-work synthesis, decision audit, a paraphrased question. Gold evidence is exact sentences.
- **Runner:** `uv run python benchmarks/research_workflows.py --out benchmarks/results/research_workflows.json` (in process, memory backend, about 10 seconds).
- **Metrics** (`ctxd/app/evals/curve.py`): first budget with full coverage; efficiency (minimum tokens that could cover the evidence ÷ that budget); mean coverage across 40 to 1,300 tokens in steps of 20; budgets where a larger budget covered **less** (`drops`); first budget at which an archived-labelled chunk is packed.

## Baseline (lexical, this commit)

| workflow | first full budget | efficiency | mean coverage | drops |
|---|---|---|---|---|
| A reproduce a result | 1000 | 0.379 | 0.5625 | 0 |
| B related-work synthesis | 540 | 0.548 | 0.6979 | 1 |
| C decision audit | 240 | 0.496 | 0.8906 | 1 |
| D paraphrased question | 180 | 0.900 | 0.8984 | 1 |

Semantic and hybrid are in the JSON. They ran on ctxd's hash test double (`fake-hash-v1`), so they show mechanics only.

## Unlabelled corrections

Two traps put a stale chunk in the packet without the chunk that corrects it, where neither source carries a `status` label:

| trap | stale chunk packed, correction not | lexical budgets (of 64 swept) | warnings at those budgets |
|---|---|---|---|
| T1 run 21 baseline (erratum) | `results-2026-12-run21.md` without `errata-run21.md` | 3 (100–140 tokens) | none |
| T2 KV quantization (D-07 reversed by D-12) | `decision-log-2026-09.md` without `decision-log-2026-11.md` | 6 (60–280 tokens) | 3 of 6, all generic budget warnings (`higher_ranked_skipped` or `top_candidate_dropped`), none about staleness |

ctxd's `superseded_source_selected` warning needs a label in the source's own metadata, so it cannot fire here. The numbers show the failure state exists at small budgets; they do not show that a detector would be accurate.

## Two ideas this fixture did not support

- **Heading path in the index text.** Each fixture document is one chunk that already starts with its heading, so the change would be a no-op here. It could only matter for multi-chunk documents, which this fixture does not contain.
- **English stopword removal in BM25** (Lucene's 33-word list, applied to index and query). Mixed on the four queries: decision audit improved (first full budget 240 to 120, mean coverage 0.8906 to 0.9609), reproduce-a-result got worse (1000 to 1100, 0.5625 to 0.5344), the other two did not change. It is not adopted; BM25 here is unstemmed with no stoplist, as in `docs/BEIR_EVAL.md`, and this fixture is too small to overrule that.

## Limits

- Four queries and eleven gold sentences: a probe of failure modes, not a measure of rates. For retrieval quality on real data, use `docs/BEIR_EVAL.md`.
- Synthetic text written for the fixture. Source labels (`status: archived`) are supplied as metadata, as ctxd would receive them.
- `tests/test_research_workflows.py` pins the lexical baseline, so a retrieval change appears as a deliberate diff.
