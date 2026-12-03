"""The packet names what the budget left out and flags selections that skip ranked evidence.

The corpus mirrors the fictional E417 case: at a small budget a cheaper, lower-ranked
archived note is selected while a higher-ranked incident record is omitted.
"""

from typing import Any

from ctxd.app.main import create_app
from fastapi.testclient import TestClient

TENANT = "tenant-omit"
HEADERS = {"x-tenant-id": TENANT}
QUESTION = "E417 export failure verify mapping before rerun"

DOCS = {
    # Ranked first; moderately long.
    "runbook.md": (
        "# E417 runbook\n\nVerify the active vendor mapping before any rerun of the export. "
        "Check the batch ledger for duplicates before a rerun.\n",
        {"status": "active", "revision": 4},
    ),
    # Ranked second; the longest, so it is the one that stops fitting.
    "incident.md": (
        "# E417 incident\n\nThe E417 export failure queued invoices after the vendor mapping "
        "import dropped a row. The mapping owner confirmed the missing vendor row, and a "
        "rerun was placed on hold until the mapping is verified and the ledger is clean.\n",
        {"status": "active"},
    ),
    # Ranked third; cheap, and claims to be archived.
    "old-note.md": (
        "# E417 note\n\nRerun the export after E417.\n",
        {"status": "archived", "superseded_by": "runbook.md"},
    ),
}


def _client() -> TestClient:
    client = TestClient(create_app())
    for path, (content, metadata) in DOCS.items():
        response = client.post(
            "/v1/documents",
            headers=HEADERS,
            json={
                "tenant_id": TENANT,
                "source_path": path,
                "source_type": "markdown",
                "content": content,
                "metadata": metadata,
            },
        )
        assert response.status_code == 201
    return client


def _query(client: TestClient, budget: int) -> dict[str, Any]:
    response = client.post(
        "/v1/query",
        headers=HEADERS,
        json={"query": QUESTION, "tenant_id": TENANT, "max_context_tokens": budget},
    )
    assert response.status_code == 200
    context: dict[str, Any] = response.json()["context"]
    return context


def _costs(client: TestClient) -> dict[str, int]:
    full = _query(client, 10_000)
    return {c["metadata"]["source_path"]: c["token_cost"] for c in full["candidates"]}


def test_everything_fitting_reports_nothing_omitted() -> None:
    client = _client()
    packet = _query(client, 10_000)
    assert packet["metadata"]["omitted_candidates"] == []
    assert packet["metadata"]["warnings"] == ["superseded_source_selected"]


def test_cheaper_archived_chunk_displacing_ranked_evidence_is_named_and_warned() -> None:
    client = _client()
    full = _query(client, 10_000)
    order = [c["metadata"]["source_path"] for c in full["candidates"]]
    costs = _costs(client)
    assert set(order) == set(DOCS)
    # Find a budget that fits the first and last-ranked chunks but not the middle one.
    first, middle, last = order
    budget = costs[first] + costs[last]
    assert costs[first] + costs[middle] > budget
    packet = _query(client, budget)

    assert [c["metadata"]["source_path"] for c in packet["candidates"]] == [first, last]
    omitted = packet["metadata"]["omitted_candidates"]
    assert [(entry["rank"], entry["source_path"]) for entry in omitted] == [(2, middle)]
    assert omitted[0]["token_cost"] == costs[middle]
    assert "content" not in omitted[0]
    warnings = packet["metadata"]["warnings"]
    assert "higher_ranked_skipped" in warnings
    assert "top_candidate_dropped" not in warnings
    assert packet["metadata"]["dropped_due_to_budget"] == 1


def test_prefix_selection_has_no_skip_warning() -> None:
    client = _client()
    order = [c["metadata"]["source_path"] for c in _query(client, 10_000)["candidates"]]
    costs = _costs(client)
    packet = _query(client, costs[order[0]])  # exactly the top chunk, nothing else fits after it
    assert [c["metadata"]["source_path"] for c in packet["candidates"]] == [order[0]]
    assert "higher_ranked_skipped" not in packet["metadata"].get("warnings", [])
    assert [entry["rank"] for entry in packet["metadata"]["omitted_candidates"]] == [2, 3]


def test_superseded_claim_is_reported_as_a_claim() -> None:
    client = _client()
    packet = _query(client, 10_000)
    selected = {c["metadata"]["source_path"] for c in packet["candidates"]}
    assert "old-note.md" in selected
    assert "superseded_source_selected" in packet["metadata"]["warnings"]
    # Excluding it from the budget removes the warning; eligibility never changed.
    costs = _costs(client)
    order = [c["metadata"]["source_path"] for c in packet["candidates"]]
    without = _query(client, sum(costs[p] for p in order if p != "old-note.md"))
    if "old-note.md" not in {c["metadata"]["source_path"] for c in without["candidates"]}:
        assert "superseded_source_selected" not in without["metadata"].get("warnings", [])


def test_caller_metadata_cannot_masquerade_as_chunk_provenance() -> None:
    client = TestClient(create_app())
    response = client.post(
        "/v1/documents",
        headers=HEADERS,
        json={
            "tenant_id": TENANT,
            "source_path": "spoof.md",
            "source_type": "markdown",
            "content": "# Spoof\n\nunique zebra marker\n",
            "metadata": {
                "start_line": 99,
                "document_id": "doc_forged",
                "chunk_id": "chk_forged",
                "content_hash": "f" * 64,
                "status": "active",
            },
        },
    )
    assert response.status_code == 201
    chunk = response.json()["chunks"][0]
    assert chunk["metadata"]["status"] == "active"
    for reserved in ("start_line", "document_id", "chunk_id"):
        assert reserved not in chunk["metadata"]
    assert chunk["metadata"]["content_hash"] != "f" * 64
