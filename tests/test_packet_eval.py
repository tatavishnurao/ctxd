import json
from pathlib import Path

import pytest
from ctxd.app.evals.packet import evaluate_packet, load_fixture
from ctxd.app.main import create_app
from ctxd.app.models.domain import ContextCandidate, ContextPacket, SourceType
from ctxd.app.storage.documents import InMemoryDocumentStore
from fastapi.testclient import TestClient

MANIFEST = Path("tools/dashboard/fixture-evaluation.json")


def test_live_assembly_path_budget_transition_and_controls() -> None:
    fixture, documents = load_fixture(MANIFEST)
    with TestClient(create_app(InMemoryDocumentStore())) as client:
        for document in documents:
            assert (
                client.post(
                    "/v1/documents",
                    headers={"x-tenant-id": document.tenant_id},
                    json=document.model_dump(mode="json"),
                ).status_code
                == 201
            )
        for task, budget, total, hits, retrieved in [
            (fixture.tasks[0], 600, 208, 4, 6),
            (fixture.tasks[0], 80, 80, 3, 6),
            (fixture.tasks[0], 64, 64, 2, 6),
            (fixture.tasks[0], 1, 0, 0, 6),
            (fixture.tasks[1], 600, None, 1, None),
            (fixture.tasks[2], 700, None, 2, 2),
            (fixture.tasks[3], 600, 0, 0, 0),
        ]:
            response = client.post(
                "/v1/query",
                headers={"x-tenant-id": task.tenant_id},
                json={
                    "query": task.question,
                    "tenant_id": task.tenant_id,
                    "retrieval_mode": "lexical",
                    "max_context_tokens": budget,
                },
            )
            assert response.status_code == 200
            packet = ContextPacket.model_validate(response.json()["context"])
            assert packet.token_budget == budget
            if total is not None:
                assert packet.context_tokens == total
            if retrieved is not None:
                assert packet.metadata["retrieved_candidate_count"] == retrieved
            coverage = evaluate_packet(fixture, task, packet)
            assert coverage.covered_count == hits
            if task.required:
                assert coverage.all_required_present is (hits == len(task.required))
            else:
                assert coverage.all_required_present is None
                assert coverage.coverage is None
            if budget == 64:
                assert [hit.span.source_path for hit in coverage.archived] == ["kb-031.md"]
                assert not coverage.distractors
            if budget == 1:
                assert packet.metadata["warnings"] == ["top_candidate_dropped"]
            if task.task_id == "e417-mapping-signal":
                assert len(coverage.required[0].matches) == 2
            if task.task_id == "cal29-two-passages":
                assert len({c.metadata["document_id"] for c in packet.candidates}) == 1
                assert len({hits.matches[0].candidate_index for hits in coverage.required}) == 2


def test_complete_span_text_required_dedup_and_overlapping_annotations() -> None:
    fixture, _ = load_fixture(MANIFEST)
    task = fixture.tasks[0].model_copy(deep=True)
    span = task.required[0].alternatives[0]
    doc = next(doc for doc in fixture.documents if doc.source_path == span.source_path)
    task.archived = [span]
    task.distractors = [span]
    candidate = ContextCandidate(
        source_id="runtime-chunk-id",
        source_type=SourceType.DOCUMENT,
        content=span.text,
        token_cost=1,
        metadata={
            "source_path": doc.source_path,
            "document_id": doc.document_id,
            "document_content_hash": doc.content_hash,
            "start_line": span.start_line,
            "end_line": span.end_line,
        },
    )
    packet = ContextPacket(token_budget=10, candidates=[candidate, candidate])
    result = evaluate_packet(fixture, task, packet)
    assert result.covered_count == 1
    assert result.coverage == 0.25
    assert len(result.required[0].matches) == len(result.archived) == len(result.distractors) == 1
    assert not result.required[0].matches[0].larger_chunk

    candidate.metadata["end_line"] -= 1
    assert evaluate_packet(fixture, task, packet).covered_count == 0
    candidate.metadata["end_line"] += 1
    candidate.content = span.text[:20]  # Same locator can describe a partial oversized line.
    assert evaluate_packet(fixture, task, packet).covered_count == 0
    candidate.metadata["document_content_hash"] = "wrong-fixture-version"
    with pytest.raises(ValueError, match="provenance"):
        evaluate_packet(fixture, task, packet)


@pytest.mark.parametrize("fault", ["range", "missing-source", "drift", "missing-file"])
def test_invalid_fixture_annotations_fail(tmp_path: Path, fault: str) -> None:
    data = json.loads(MANIFEST.read_text())
    for doc in data["documents"]:
        file = tmp_path / doc["file"]
        file.parent.mkdir(exist_ok=True)
        file.write_bytes((MANIFEST.parent / doc["file"]).read_bytes())
    span = data["tasks"][0]["required"][0]["alternatives"][0]
    match fault:
        case "range":
            span["end_line"] = 1
        case "missing-source":
            span["source_path"] = "missing.md"
        case "drift":
            span["text"] = "does not match the fixture"
        case "missing-file":
            (tmp_path / data["documents"][0]["file"]).unlink()
    path = tmp_path / MANIFEST.name
    path.write_text(json.dumps(data))
    with pytest.raises((ValueError, FileNotFoundError)):
        load_fixture(path)


def test_memory_api_reingestion_preserves_chunks_and_tenant_metadata() -> None:
    store = InMemoryDocumentStore()
    with TestClient(create_app(store)) as client:
        payload = {
            "source_path": "mapping.md",
            "source_type": "markdown",
            "content": "Fictional vendor mapping ledger.",
        }

        def ingest(tenant, metadata):
            return client.post(
                "/v1/documents",
                headers={"x-tenant-id": tenant},
                json=dict(payload, tenant_id=tenant, metadata=metadata),
            )

        first = ingest("tenant-a", {"status": "active", "revision": "1"})
        assert first.status_code == 201
        assert ingest("tenant-b", {"status": "unknown"}).status_code == 201
        second = ingest("tenant-a", {"status": "archived", "superseded_by": "v2.md"})
        assert second.status_code == 200
        assert ingest("tenant-a", {}).json() == second.json()
        assert [c["chunk_id"] for c in first.json()["chunks"]] == [
            c["chunk_id"] for c in second.json()["chunks"]
        ]
        assert second.json()["chunks"][0]["metadata"]["status"] == "archived"
        for tenant, expected in [
            ("tenant-a", {"status": "archived", "revision": "1", "superseded_by": "v2.md"}),
            ("tenant-b", {"status": "unknown"}),
        ]:
            for mode in ["lexical", "semantic", "hybrid"]:
                packet = client.post(
                    "/v1/query",
                    headers={"x-tenant-id": tenant},
                    json={
                        "query": "vendor mapping",
                        "tenant_id": tenant,
                        "retrieval_mode": mode,
                    },
                ).json()["context"]
                meta = packet["candidates"][0]["metadata"]
                assert meta["source_metadata"] == expected
                assert meta["document_content_hash"] == first.json()["document"]["content_hash"]

        assert (
            ingest("tenant-a", {"revision": None}).json()["document"]["metadata"]["revision"]
            is None
        )
        after = client.post(
            "/v1/query",
            headers={"x-tenant-id": "tenant-a"},
            json={
                "query": "vendor mapping",
                "tenant_id": "tenant-a",
                "retrieval_mode": "lexical",
            },
        ).json()["context"]
        assert "revision" not in after["candidates"][0]["metadata"]["source_metadata"]
