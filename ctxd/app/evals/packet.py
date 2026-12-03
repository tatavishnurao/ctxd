"""Fictional packet-level evaluation using public source/line provenance.

The older exact-character evidence evaluator takes a frozen full candidate set.
These labels can also be scored against selected-only API responses.
"""

import re
from pathlib import Path
from typing import Literal, Self

from pydantic import Field, PositiveInt, model_validator

from ctxd.app.evals.evidence import StrictModel
from ctxd.app.ingestion.loaders import content_sha256, deterministic_document_id, normalize_content
from ctxd.app.models.domain import ContextPacket, DocumentIngestRequest, DocumentSourceType

# One explicit whitespace class shared with tools/dashboard/dashboard.js (a test keeps them in
# step). str.split() and JavaScript's \s disagree on U+0085, U+001C-U+001F and U+FEFF.
_WHITESPACE = re.compile(r"[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+")


def normalize_whitespace(text: str) -> str:
    return _WHITESPACE.sub(" ", text).strip(" ")


class LineSpan(StrictModel):
    source_path: str = Field(min_length=1)
    start_line: PositiveInt
    end_line: PositiveInt
    text: str = Field(min_length=1)

    @model_validator(mode="after")
    def valid_range(self) -> Self:
        if self.end_line < self.start_line:
            raise ValueError("line spans are nonempty, one-based and inclusive")
        return self


class RequiredItem(StrictModel):
    item_id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    alternatives: list[LineSpan] = Field(min_length=1)


class Task(StrictModel):
    task_id: str = Field(min_length=1)
    question: str = Field(min_length=1)
    purpose: str = Field(min_length=1)
    tenant_id: str = Field(min_length=1)
    partition: Literal["development", "control"]
    required: list[RequiredItem]
    archived: list[LineSpan] = Field(default_factory=list)
    distractors: list[LineSpan] = Field(default_factory=list)

    @model_validator(mode="after")
    def unique_items(self) -> Self:
        if len({item.item_id for item in self.required}) != len(self.required):
            raise ValueError("duplicate requirement ID")
        return self


class FixtureDocument(StrictModel):
    tenant_id: str = Field(min_length=1)
    source_path: str = Field(min_length=1)
    file: str = Field(min_length=1)
    document_id: str = Field(pattern=r"^doc_[a-f0-9]{24}$")
    content_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    metadata: dict[str, str]


class PacketFixture(StrictModel):
    version: str = Field(min_length=1)
    documents: list[FixtureDocument] = Field(min_length=1)
    tasks: list[Task] = Field(min_length=1)


class SpanMatch(StrictModel):
    span: LineSpan
    candidate_index: int
    larger_chunk: bool


class ItemResult(StrictModel):
    item_id: str
    label: str
    matches: list[SpanMatch]


class Coverage(StrictModel):
    required: list[ItemResult]
    covered_count: int
    required_count: int
    coverage: float | None
    all_required_present: bool | None
    archived: list[SpanMatch]
    distractors: list[SpanMatch]


def load_fixture(path: Path) -> tuple[PacketFixture, list[DocumentIngestRequest]]:
    fixture = PacketFixture.model_validate_json(path.read_bytes(), strict=True)
    sources: dict[tuple[str, str], list[str]] = {}
    ingest: list[DocumentIngestRequest] = []
    root = path.parent.resolve()
    for document in fixture.documents:
        key = (document.tenant_id, document.source_path)
        if key in sources:
            raise ValueError(f"duplicate fixture document: {key}")
        file = (root / document.file).resolve()
        if not file.is_relative_to(root) or file.name != document.source_path:
            raise ValueError(f"invalid fixture file path: {document.file}")
        content = normalize_content(file.read_text(encoding="utf-8"))
        if (
            content_sha256(content) != document.content_hash
            or deterministic_document_id(*key) != document.document_id
        ):
            raise ValueError(f"fixture content hash or document identity changed: {key}")
        sources[key] = content.split("\n")
        ingest.append(
            DocumentIngestRequest(
                tenant_id=document.tenant_id,
                source_path=document.source_path,
                source_type=DocumentSourceType.MARKDOWN,
                content=content,
                metadata=dict(document.metadata),
            )
        )
    if len({task.task_id for task in fixture.tasks}) != len(fixture.tasks):
        raise ValueError("duplicate fixture task")
    if len({(task.tenant_id, task.question) for task in fixture.tasks}) != len(fixture.tasks):
        raise ValueError("duplicate fixture task inputs")
    for task in fixture.tasks:
        if task.tenant_id not in {document.tenant_id for document in fixture.documents}:
            raise ValueError(f"unknown fixture tenant: {task.tenant_id}")
        spans = [span for item in task.required for span in item.alternatives]
        for span in [*spans, *task.archived, *task.distractors]:
            lines = sources.get((task.tenant_id, span.source_path), [])
            if span.end_line > len(lines):
                raise ValueError(f"unknown or out-of-bounds fixture span: {task.task_id}, {span}")
            expected = normalize_whitespace(" ".join(lines[span.start_line - 1 : span.end_line]))
            if not expected or expected != span.text:
                raise ValueError(f"fixture span text drift: {task.task_id}, {span}")
    return fixture, ingest


def evaluate_packet(fixture: PacketFixture, task: Task, packet: ContextPacket) -> Coverage:
    """Count each item once if one returned chunk contains a full alternative.

    Match tenant-scoped path and document ID plus normalized document SHA-256.
    Inclusive line ranges must contain the whole annotated span, including its
    literal whitespace-normalized text. Adjacent or
    partially overlapping chunks are never stitched together. Other sources
    receive no credit. A known source with mismatched provenance blocks scoring.
    """
    documents = {
        doc.source_path: doc for doc in fixture.documents if doc.tenant_id == task.tenant_id
    }
    returned: dict[str, list[tuple[int, int, int, str]]] = {}
    seen: set[tuple[str, int, int, str]] = set()
    for index, candidate in enumerate(packet.candidates):
        meta = candidate.metadata
        path = meta.get("source_path")
        if not isinstance(path, str) or path not in documents:
            if any(meta.get("document_id") == doc.document_id for doc in documents.values()):
                raise ValueError("returned fixture document has a mismatched path")
            continue
        expected = documents[path]
        first, last = meta.get("start_line"), meta.get("end_line")
        if (
            candidate.source_type != "document"
            or meta.get("document_id") != expected.document_id
            or meta.get("document_content_hash") != expected.content_hash
            or type(first) is not int
            or type(last) is not int
            or not 1 <= first <= last
        ):
            raise ValueError(f"fixture provenance does not match: {path}")
        content = normalize_whitespace(candidate.content)
        locator = (path, first, last, content)
        if locator not in seen:
            returned.setdefault(path, []).append((index, first, last, content))
            seen.add(locator)

    def matches(spans: list[LineSpan]) -> list[SpanMatch]:
        return [
            SpanMatch(
                span=span,
                candidate_index=index,
                larger_chunk=(first, last) != (span.start_line, span.end_line),
            )
            for span in spans
            for index, first, last, content in returned.get(span.source_path, [])
            if first <= span.start_line and span.end_line <= last and span.text in content
        ]

    items = [
        ItemResult(item_id=item.item_id, label=item.label, matches=matches(item.alternatives))
        for item in task.required
    ]
    applicable = bool(items)
    covered = sum(bool(item.matches) for item in items)
    return Coverage(
        required=items,
        covered_count=covered,
        required_count=len(items),
        coverage=covered / len(items) if applicable else None,
        all_required_present=covered == len(items) if applicable else None,
        archived=matches(task.archived),
        distractors=matches(task.distractors),
    )
