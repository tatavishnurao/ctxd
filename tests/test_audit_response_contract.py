"""Locks the /v1/documents and /v1/query keys that tools/audit reads."""

from ctxd.app.main import create_app
from ctxd.app.storage.documents import InMemoryDocumentStore
from fastapi.testclient import TestClient

TENANT = "tenant-contract"
HEADERS = {"x-tenant-id": TENANT}
PROVENANCE = {
    "document_id",
    "chunk_id",
    "source_path",
    "document_content_hash",
    "start_line",
    "end_line",
    "ordinal",
    "source_metadata",
}


def test_keys_the_audit_page_reads() -> None:
    client = TestClient(create_app(InMemoryDocumentStore()))
    for name in ("one.md", "two.md"):
        ingest = client.post(
            "/v1/documents",
            headers=HEADERS,
            json={
                "tenant_id": TENANT,
                "source_path": name,
                "source_type": "markdown",
                "content": f"# {name}\n\nqueue stuck after the nightly job\n",
                "metadata": {"status": "archived"},
            },
        )
        assert ingest.status_code == 201
    body = ingest.json()
    assert body["created"] is True
    assert {"document_id", "content", "content_hash", "metadata"} <= body["document"].keys()
    assert {"chunk_id", "start_line", "end_line", "token_count", "content_hash"} <= body["chunks"][
        0
    ].keys()

    full = client.post(
        "/v1/query", headers=HEADERS, json={"tenant_id": TENANT, "query": "stuck queue"}
    ).json()["context"]
    cost = full["candidates"][0]["token_cost"]
    packet = client.post(
        "/v1/query",
        headers=HEADERS,
        json={"tenant_id": TENANT, "query": "stuck queue", "max_context_tokens": cost},
    ).json()["context"]

    assert {"packet_id", "candidates", "token_budget", "context_tokens", "metadata"} <= (
        packet.keys()
    )
    metadata = packet["metadata"]
    assert {
        "omitted_candidates",
        "warnings",
        "retrieved_candidate_count",
        "selected_candidate_count",
        "dropped_due_to_budget",
        "requested_mode",
    } <= metadata.keys()
    candidate = packet["candidates"][0]
    assert {"source_id", "content", "token_cost", "relevance_score", "metadata"} <= (
        candidate.keys()
    )
    assert candidate["metadata"].keys() >= PROVENANCE
    assert candidate["metadata"]["source_metadata"] == {"status": "archived"}
    assert {"rank", "source_id", "source_path", "start_line", "end_line", "token_cost"} <= (
        metadata["omitted_candidates"][0].keys()
    )
    assert client.get("/openapi.json").json()["info"]["version"]


def test_tenant_mismatch_is_refused_with_a_readable_detail() -> None:
    client = TestClient(create_app(InMemoryDocumentStore()))
    response = client.post("/v1/query", headers=HEADERS, json={"tenant_id": "other", "query": "x"})
    assert response.status_code == 403
    assert "tenant" in response.json()["detail"]
