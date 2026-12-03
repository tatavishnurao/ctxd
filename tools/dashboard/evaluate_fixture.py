"""Seed/query a disposable local ctxd API and report fictional task coverage."""

import argparse
import http.client
import json
import platform
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from ctxd.app.evals.packet import evaluate_packet, load_fixture
from ctxd.app.models.domain import QueryRequest, QueryResponse, RetrievalMode

MANIFEST = Path(__file__).with_name("fixture-evaluation.json")


def request_json(base: str, route: str, tenant: str, payload: str | None = None) -> dict[str, Any]:
    url = urlsplit(base)
    if (
        url.scheme != "http"
        or url.hostname not in {"127.0.0.1", "::1", "localhost"}
        or url.username
        or url.password
        or url.path.rstrip("/")
        or url.query
        or url.fragment
    ):
        raise ValueError("enter a loopback HTTP API origin, without credentials or an API path")
    with_connection = http.client.HTTPConnection(url.hostname, url.port, timeout=30)
    try:
        with_connection.request(
            "POST" if payload is not None else "GET",
            route,
            payload.encode("utf-8") if payload is not None else None,
            {
                "content-type": "application/json",
                "x-tenant-id": tenant,
            },
        )
        response = with_connection.getresponse()
        if response.status not in (200, 201):
            raise RuntimeError(f"{route} returned HTTP {response.status}")
        result: dict[str, Any] = json.load(response)
        return result
    finally:
        with_connection.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="origin of a disposable local development API")
    parser.add_argument("--seed", action="store_true", help="write fictional fixture documents")
    parser.add_argument("--seed-only", action="store_true", help="write fixture documents and exit")
    parser.add_argument("--mode", choices=list(RetrievalMode), default=RetrievalMode.LEXICAL)
    parser.add_argument("--budgets", nargs="+", type=int, default=[700, 600, 80, 64, 1])
    parser.add_argument("--task", help="evaluate only the specified task ID")
    args = parser.parse_args()
    fixture, documents = load_fixture(MANIFEST)
    tasks = [task for task in fixture.tasks if args.task is None or task.task_id == args.task]
    if not tasks:
        parser.error("unknown task ID")
    if any(budget < 1 for budget in args.budgets):
        parser.error("budgets must be positive")
    if args.seed or args.seed_only:
        for doc in documents:
            request_json(args.api, "/v1/documents", doc.tenant_id, doc.model_dump_json())
    if args.seed_only:
        print(f"Seeded {len(documents)} documents for {fixture.version}.")
        return
    embedding_indexes = {}
    for tenant in sorted({task.tenant_id for task in tasks}):
        try:
            embedding_indexes[tenant] = request_json(
                args.api, "/v1/index/semantic-statistics", tenant
            )
        except RuntimeError as exc:
            embedding_indexes[tenant] = {"unavailable": str(exc)}
    runs = []
    for task in tasks:
        for budget in args.budgets:
            request = QueryRequest(
                query=task.question,
                tenant_id=task.tenant_id,
                retrieval_mode=args.mode,
                max_context_tokens=budget,
            )
            response = QueryResponse.model_validate(
                request_json(args.api, "/v1/query", task.tenant_id, request.model_dump_json())
            )
            packet = response.context
            if (
                packet is None
                or packet.token_budget != budget
                or response.metadata.get("tenant_id") != task.tenant_id
                or packet.metadata.get("requested_mode") != args.mode
            ):
                raise RuntimeError("response did not match the submitted task inputs")
            coverage = evaluate_packet(fixture, task, packet)
            runs.append(
                {
                    "task_id": task.task_id,
                    "partition": task.partition,
                    "purpose": task.purpose,
                    "request": request.model_dump(mode="json"),
                    "request_id": response.request_id,
                    "strategy": "greedy_ranked_whole_chunk",
                    "packet": packet.model_dump(mode="json"),
                    "evaluation": coverage.model_dump(mode="json"),
                }
            )
    print(
        json.dumps(
            {
                "fixture_version": fixture.version,
                "manifest": MANIFEST.name,
                "transport": "live HTTP /v1/query",
                "client_python": platform.python_version(),
                "api": args.api,
                "embedding_index_by_tenant": embedding_indexes,
                "notes": (
                    "Provider/backend are server settings. See packet embedding_version when "
                    "exposed. The payload does not reveal per-source omission causes."
                ),
                "runs": runs,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
