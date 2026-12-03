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

## Limits

- Four queries and eleven gold sentences: a probe of failure modes, not a measure of rates. For retrieval quality on real data, use `docs/BEIR_EVAL.md`.
- Synthetic text written for the fixture. Source labels (`status: archived`) are supplied as metadata, as ctxd would receive them.
- `tests/test_research_workflows.py` pins the lexical baseline, so a retrieval change appears as a deliberate diff.
