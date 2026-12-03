"""The tenant context audit page: its JavaScript tests, sample corpus and parity with ctxd."""

import json
import re
import shutil
import subprocess
from itertools import combinations
from pathlib import Path
from typing import Any

import pytest
from ctxd.app.evals.packet import Task, evaluate_packet, load_fixture
from ctxd.app.ingestion.chunking import ApproximateTokenCounter
from ctxd.app.main import create_app
from ctxd.app.models.domain import SOURCE_METADATA_KEYS, ContextPacket
from ctxd.app.storage.documents import InMemoryDocumentStore
from fastapi.testclient import TestClient

AUDIT = Path(__file__).resolve().parents[1] / "tools/audit"
MANIFEST = AUDIT / "sample/manifest.json"
STALE = "inbound-idoc-runbook_ARCHIVED.md"
CURRENT = "inbound-idoc-runbook.md"
needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def node(script: str, payload: object) -> Any:
    result = subprocess.run(
        ["node", "-e", script],
        cwd=AUDIT,
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return json.loads(result.stdout)


READ = "const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));"


@pytest.fixture(scope="module")
def client() -> TestClient:
    _, documents = load_fixture(MANIFEST)
    client = TestClient(create_app(InMemoryDocumentStore()))
    for document in documents:
        response = client.post(
            "/v1/documents",
            headers={"x-tenant-id": document.tenant_id},
            json=document.model_dump(mode="json"),
        )
        assert response.status_code == 201
    return client


def query(client: TestClient, task: Task, budget: int) -> ContextPacket:
    response = client.post(
        "/v1/query",
        headers={"x-tenant-id": task.tenant_id},
        json={"query": task.question, "tenant_id": task.tenant_id, "max_context_tokens": budget},
    )
    assert response.status_code == 200
    return ContextPacket.model_validate(response.json()["context"])


@needs_node
def test_javascript_unit_tests() -> None:
    files = sorted(str(path) for path in (AUDIT / "tests").glob("*.test.js"))
    assert files
    result = subprocess.run(["node", "--test", *files], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


@needs_node
def test_javascript_files_parse() -> None:
    for name in ("parser.js", "core.js", "audit.js"):
        subprocess.run(["node", "--check", str(AUDIT / name)], check=True)


@needs_node
def test_parser_keys_and_manifest_metadata_match() -> None:
    fixture, documents = load_fixture(MANIFEST)
    out = node(
        READ + "const P = require('./parser.js'); process.stdout.write(JSON.stringify({"
        "keys: P.SOURCE_METADATA_KEYS, parsed: input.map(d => P.parseMetadata(d[0], d[1]).metadata)"
        "}));",
        [[d.source_path, d.content] for d in documents],
    )
    assert tuple(out["keys"]) == SOURCE_METADATA_KEYS
    assert out["parsed"] == [d.metadata for d in fixture.documents]


@needs_node
def test_token_counts_and_stale_rule_match_ctxd() -> None:
    _, documents = load_fixture(MANIFEST)
    samples = [d.content for d in documents] + [
        "naïve café — 手順書, x_1 ½ Ⅻ ٣",
        "a\u0085b\u001cc\ufeffd\u00a0e\u3000f\u180eg",
        "é 📄 `code` a-b",
    ]
    counts = node(
        READ + "const C = require('./core.js');"
        "process.stdout.write(JSON.stringify(input.map(C.countTokens)));",
        samples,
    )
    assert counts == [ApproximateTokenCounter().count(text) for text in samples]


def test_sample_is_labelled_synthetic_and_sized() -> None:
    _, documents = load_fixture(MANIFEST)
    texts = [d.content for d in documents]
    texts += [path.read_text(encoding="utf-8") for path in (AUDIT / "sample/tickets").glob("*.md")]
    for text in texts:
        assert "synthetic sample" in text.lower()
        assert 150 <= len(text.split()) <= 450


def test_manifest_questions_are_the_ticket_files() -> None:
    fixture, _ = load_fixture(MANIFEST)
    for task in fixture.tasks:
        ticket = AUDIT / f"sample/tickets/{task.task_id}.md"
        assert task.question == ticket.read_text(encoding="utf-8").strip()


def test_stale_document_outranks_current_and_displaces_it(client: TestClient) -> None:
    fixture, _ = load_fixture(MANIFEST)
    task = fixture.tasks[0]
    full = query(client, task, 1_000_000)
    ranked = [c.metadata["source_path"] for c in full.candidates]
    assert ranked[0] == STALE
    assert ranked.index(CURRENT) > 0
    assert evaluate_packet(fixture, task, full).all_required_present
    # The page's default budget.
    packet = query(client, task, 600)
    assert packet.metadata["warnings"] == ["higher_ranked_skipped", "superseded_source_selected"]
    assert packet.metadata["omitted_candidates"][0]["source_path"] == CURRENT


def test_sample_tenants_never_see_each_other(client: TestClient) -> None:
    fixture, _ = load_fixture(MANIFEST)
    owned: dict[str, set[str]] = {}
    for doc in fixture.documents:
        owned.setdefault(doc.tenant_id, set()).add(doc.document_id)
    for task in fixture.tasks:
        for tenant in owned:
            packet = query(client, task.model_copy(update={"tenant_id": tenant}), 1_000_000)
            assert packet.candidates
            assert {c.metadata["document_id"] for c in packet.candidates} <= owned[tenant]


@needs_node
def test_page_oracle_agrees_with_the_python_evaluator(client: TestClient) -> None:
    fixture, _ = load_fixture(MANIFEST)
    task = fixture.tasks[0]
    full = query(client, task, 1_000_000)
    costs = []
    for size in range(1, len(full.candidates) + 1):
        for subset in combinations(full.candidates, size):
            trial = full.model_copy(update={"candidates": list(subset)})
            if evaluate_packet(fixture, task, trial).all_required_present:
                costs.append(sum(c.token_cost for c in subset))
    packet = query(client, task, 600)
    out = node(
        READ + "const C = require('./core.js');"
        "process.stdout.write(JSON.stringify({"
        "best: C.oracle(input.manifest, input.task, input.full).tokens,"
        "covered: C.coveredItems(input.manifest, input.task, input.packet)}));",
        {
            "manifest": json.loads(MANIFEST.read_text(encoding="utf-8")),
            "task": task.model_dump(mode="json"),
            "full": [c.model_dump(mode="json") for c in full.candidates],
            "packet": [c.model_dump(mode="json") for c in packet.candidates],
        },
    )
    assert out["best"] == min(costs)
    expected = evaluate_packet(fixture, task, packet)
    assert out["covered"] == [item.item_id for item in expected.required if item.matches]


def test_page_makes_the_required_statements_and_loads_nothing_external() -> None:
    page = (AUDIT / "index.html").read_text(encoding="utf-8")
    assert "ctxd selects evidence. It does not write an answer." in page
    for name in ("index.html", "audit.css", "audit.js", "core.js", "parser.js"):
        text = (AUDIT / name).read_text(encoding="utf-8")
        urls = re.findall(r"https?://[^\s\"'`<>)]+", text)
        assert all(re.match(r"http://(127\.0\.0\.1|localhost)", url) for url in urls), name
        assert "innerHTML" not in text
