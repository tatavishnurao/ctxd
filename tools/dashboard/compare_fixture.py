"""Paired lexical selection experiment on disposable, in-process storage."""

import argparse
import json
import platform

from ctxd.app.config.settings import Settings
from ctxd.app.context.assembler import ContextAssembler
from ctxd.app.evals.context_selection import SelectionCandidate, pack
from ctxd.app.evals.packet import evaluate_packet, load_fixture
from ctxd.app.models.domain import ContextCandidate, ContextPacket
from ctxd.app.retrieval.lexical import BM25Retriever
from ctxd.app.runtime import create_runtime
from ctxd.app.storage.documents import InMemoryDocumentStore
from tools.dashboard.evaluate_fixture import MANIFEST


class RecordedLexicalSearch:
    def __init__(self, retriever: BM25Retriever) -> None:
        self.retriever = retriever
        self.candidates: list[ContextCandidate] = []

    def search(self, query: str, tenant_id: str, top_k: int) -> list[ContextCandidate]:
        self.candidates = self.retriever.search(query, tenant_id, top_k)
        return self.candidates


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--budgets", nargs="+", type=int, default=[700, 600, 80, 64, 1])
    args = parser.parse_args()
    if any(budget < 1 for budget in args.budgets):
        parser.error("budgets must be positive")
    fixture, documents = load_fixture(MANIFEST)
    settings = Settings(
        storage_backend="memory",
        embedding_provider="fake",
        environment="development",
        auth_mode="none",
        otel_enabled=False,
    )
    services = create_runtime(InMemoryDocumentStore(), settings)
    for doc in documents:
        services.ingestion.ingest_content(**doc.model_dump())
    search = RecordedLexicalSearch(services.retriever)
    assembler = ContextAssembler(search)
    results = []
    for task in fixture.tasks:
        for budget in args.budgets:
            greedy = assembler.assemble(
                query=task.question,
                tenant_id=task.tenant_id,
                top_k=10,
                max_context_tokens=budget,
            )
            ranked = [
                SelectionCandidate(c.source_id, c.metadata["document_id"], c.content, c.token_cost)
                for c in search.candidates
            ]
            selected = pack(ranked, budget, "unique_source")
            chosen = {c.identity for c in selected}
            alternative = ContextPacket(
                token_budget=budget,
                context_tokens=sum(c.tokens for c in selected),
                candidates=[c for c in search.candidates if c.source_id in chosen],
            )
            results.append(
                {
                    "task_id": task.task_id,
                    "partition": task.partition,
                    "submitted_budget": budget,
                    "ranked_candidates": [c.model_dump(mode="json") for c in search.candidates],
                    "greedy_packet": greedy.model_dump(mode="json"),
                    "greedy_evaluation": evaluate_packet(fixture, task, greedy).model_dump(
                        mode="json"
                    ),
                    "experimental_packet": alternative.model_dump(mode="json"),
                    "experimental_evaluation": evaluate_packet(
                        fixture,
                        task,
                        alternative,
                    ).model_dump(mode="json"),
                }
            )
    print(
        json.dumps(
            {
                "fixture_version": fixture.version,
                "environment": {
                    "python": platform.python_version(),
                    "backend": "memory",
                    "mode": "lexical",
                    "top_k": 10,
                    "embedding_provider": "fake (unused in ranking)",
                    "embedding_version": services.semantic_retriever.model.version,
                },
                "experiment": (
                    "unique_source: at most one fitting chunk per document in BM25 rank order"
                ),
                "runs": results,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
