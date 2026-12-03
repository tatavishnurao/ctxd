"""Research-workflow evaluation: coverage versus token budget for lexical, semantic and hybrid.

Runs the fixture in evals/research_workflows through ctxd's own API in process (memory backend)
and writes the per-budget results. With the default fake embedding provider the semantic and hybrid
columns exercise the mechanics only; they say nothing about real semantic quality.

    uv run python benchmarks/research_workflows.py --out benchmarks/results/research_workflows.json
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from ctxd.app.config.settings import Settings
from ctxd.app.evals.curve import budgets, drops, first_full_budget, mean_coverage
from ctxd.app.main import create_app
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "evals/research_workflows"
MODES = ("lexical", "semantic", "hybrid")


def _normal(text: str) -> str:
    return " ".join(text.split())


def ingest(
    client: TestClient, tenant: str, folder: Path, labels: dict[str, Any]
) -> dict[str, dict]:
    chunks: dict[str, dict] = {}
    for path in sorted(folder.iterdir()):
        response = client.post(
            "/v1/documents",
            headers={"x-tenant-id": tenant},
            json={
                "tenant_id": tenant,
                "source_path": path.name,
                "source_type": "markdown" if path.suffix == ".md" else "text",
                "content": path.read_text(encoding="utf-8"),
                "metadata": labels.get(path.name, {}),
            },
        )
        response.raise_for_status()
        for chunk in response.json()["chunks"]:
            chunks[chunk["chunk_id"]] = {
                "path": path.name,
                "tokens": chunk["token_count"],
                "text": chunk["content"],
            }
    return chunks


def packet(
    client: TestClient,
    tenant: str,
    question: str,
    mode: str,
    budget: int,
    *,
    as_tenant: str | None = None,
):
    return client.post(
        "/v1/query",
        headers={"x-tenant-id": as_tenant or tenant},
        json={
            "tenant_id": tenant,
            "query": question,
            "top_k": 30,
            "max_context_tokens": budget,
            "retrieval_mode": mode,
        },
    )


def run(settings: Settings | None = None) -> dict[str, Any]:
    cases = json.loads((FIXTURE / "cases.json").read_text(encoding="utf-8"))
    client = TestClient(create_app(settings=settings))
    tenant, other = cases["tenant"], cases["other_tenant"]
    chunks = ingest(client, tenant, FIXTURE / "corpus", cases["labels"])
    other_chunks = ingest(client, other, FIXTURE / "corpus_other", cases["labels"])
    gold = {key: _normal(value) for key, value in cases["gold"].items()}
    sweep = budgets(**cases["budgets"])
    report: dict[str, Any] = {
        "schema": "ctxd-research-workflows-result-v1",
        "chunks": len(chunks),
        "corpus_tokens": sum(chunk["tokens"] for chunk in chunks.values()),
        "queries": {},
    }
    for query in cases["queries"]:
        need = query["need"]
        holders = {
            key: next(i for i, c in chunks.items() if gold[key] in _normal(c["text"]))
            for key in need
        }
        oracle = sum(chunks[i]["tokens"] for i in set(holders.values()))
        entry: dict[str, Any] = {
            "workflow": query["workflow"],
            "need": need,
            "oracle_tokens": oracle,
            "modes": {},
        }
        for mode in MODES:
            reference = packet(client, tenant, query["question"], mode, 100000).json()["context"]
            ranked = reference["candidates"]
            rank_of = {
                key: next(
                    (n for n, c in enumerate(ranked, 1) if gold[key] in _normal(c["content"])), None
                )
                for key in need
            }
            curve: dict[int, int] = {}
            archived_at: int | None = None
            warnings: dict[str, int] = {}
            for budget in sweep:
                ctx = packet(client, tenant, query["question"], mode, budget).json()["context"]
                texts = [_normal(c["content"]) for c in ctx["candidates"]]
                curve[budget] = sum(1 for key in need if any(gold[key] in text for text in texts))
                paths = [c["metadata"]["source_path"] for c in ctx["candidates"]]
                if archived_at is None and any("ARCHIVED" in p for p in paths):
                    archived_at = budget
                for warning in ctx["metadata"].get("warnings", []):
                    warnings.setdefault(warning, budget)
            full = first_full_budget(curve, len(need))
            entry["modes"][mode] = {
                "gold_rank": rank_of,
                "first_full_budget": full,
                "efficiency": round(oracle / full, 3) if full else None,
                "mean_coverage": round(mean_coverage(curve, len(need)), 4),
                "drops": [list(item) for item in drops(curve)],
                "archived_first_packed": archived_at,
                "first_warning_budget": warnings,
            }
        report["queries"][query["id"]] = entry
    report["traps"] = {}
    for trap in cases.get("traps", []):
        per_mode: dict[str, Any] = {}
        for mode in MODES:
            unsafe: list[int] = []
            flagged = 0
            for budget in sweep:
                ctx = packet(client, tenant, trap["question"], mode, budget).json()["context"]
                paths = [c["metadata"]["source_path"] for c in ctx["candidates"]]
                if trap["packed"] in paths and trap["missing"] not in paths:
                    unsafe.append(budget)
                    flagged += bool(ctx["metadata"].get("warnings"))
            per_mode[mode] = {
                "unsafe_budgets": len(unsafe),
                "first": unsafe[0] if unsafe else None,
                "last": unsafe[-1] if unsafe else None,
                "with_any_warning": flagged,
            }
        report["traps"][trap["id"]] = per_mode
    own = set(other_chunks)
    isolation: dict[str, Any] = {}
    for mode in MODES:
        ids = [
            c["source_id"]
            for c in packet(client, other, cases["queries"][0]["question"], mode, 100000).json()[
                "context"
            ]["candidates"]
        ]
        isolation[mode] = {"returned": len(ids), "foreign": sum(1 for i in ids if i not in own)}
    isolation["mismatch_status"] = packet(
        client, tenant, "x", "lexical", 400, as_tenant=other
    ).status_code
    report["isolation"] = isolation
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    result = run()
    text = json.dumps(result, indent=1) + "\n"
    if args.out:
        args.out.write_text(text, encoding="utf-8")
    sys.stdout.write(text if not args.out else f"wrote {args.out}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
