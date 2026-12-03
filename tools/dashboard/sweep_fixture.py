"""Sweep every integer token budget against a disposable local ctxd API.

For each fixture task this prints the budget ranges where the selected sources (and the
fixture coverage) stay the same, and the smallest set of retrieved chunks that would have
covered the task (an oracle found by subset search over the largest packet). The gap between
that oracle and the budget the greedy packer needs is the cost of packing by rank.

Coverage here means the fixture's expected evidence was present in the packet. It does not
mean the packet supports a correct decision.
"""

import argparse
from itertools import combinations
from typing import Any

from ctxd.app.evals.packet import evaluate_packet, load_fixture
from ctxd.app.models.domain import QueryRequest, QueryResponse, RetrievalMode
from evaluate_fixture import MANIFEST, request_json

MAX_ORACLE_CANDIDATES = 14


def query(api: str, task: Any, mode: RetrievalMode, budget: int) -> QueryResponse:
    request = QueryRequest(
        query=task.question,
        tenant_id=task.tenant_id,
        retrieval_mode=mode,
        max_context_tokens=budget,
    )
    body = request_json(api, "/v1/query", task.tenant_id, request.model_dump_json())
    return QueryResponse.model_validate(body)


def label(candidate: Any) -> str:
    return str(candidate.metadata.get("source_path", candidate.source_id))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="origin of a disposable local development API")
    parser.add_argument("--mode", choices=list(RetrievalMode), default=RetrievalMode.LEXICAL)
    parser.add_argument("--task", help="sweep only this task ID")
    parser.add_argument("--ceiling", type=int, default=4000, help="largest budget to try")
    args = parser.parse_args()
    fixture, _ = load_fixture(MANIFEST)
    for task in fixture.tasks:
        if args.task and task.task_id != args.task:
            continue
        # The largest budget returns every retrieved chunk; its total is the sweep ceiling.
        full = query(args.api, task, args.mode, args.ceiling).context
        if full is None or not full.candidates:
            print(f"{task.task_id}: no candidates retrieved\n")
            continue
        total = sum(c.token_cost for c in full.candidates)
        print(
            f"{task.task_id} [{task.partition}] retrieved {len(full.candidates)} chunks, "
            f"{total} tokens"
        )
        previous: tuple[tuple[str, ...], str] | None = None
        start = 1
        for budget in range(1, total + 2):
            packet = query(args.api, task, args.mode, budget).context
            assert packet is not None
            sources = tuple(label(c) for c in packet.candidates)
            coverage = evaluate_packet(fixture, task, packet)
            state = (sources, f"{coverage.covered_count}/{coverage.required_count}")
            if previous is not None and state != previous:
                print(
                    f"  {start:>4}-{budget - 1:<4} {previous[1]:>4}  "
                    f"{', '.join(previous[0]) or '(empty)'}"
                )
                start = budget
            previous = state
        if previous is not None:
            print(f"  {start:>4}+     {previous[1]:>4}  {', '.join(previous[0]) or '(empty)'}")
        if len(full.candidates) <= MAX_ORACLE_CANDIDATES and coverage.required_count:
            best: tuple[int, tuple[str, ...]] | None = None
            for size in range(1, len(full.candidates) + 1):
                for subset in combinations(full.candidates, size):
                    trial = full.model_copy(update={"candidates": list(subset)})
                    if (
                        evaluate_packet(fixture, task, trial).covered_count
                        == coverage.required_count
                    ):
                        cost = sum(c.token_cost for c in subset)
                        if best is None or cost < best[0]:
                            best = (cost, tuple(label(c) for c in subset))
            if best:
                print(f"  oracle minimum cover: {best[0]} tokens ({', '.join(best[1])})")
        print()


if __name__ == "__main__":
    main()
