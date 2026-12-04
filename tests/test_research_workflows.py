"""The research-workflow fixture: curve helpers, fixture integrity and the lexical baseline."""

import importlib.util
import sys
from pathlib import Path

import pytest
from ctxd.app.evals.curve import budgets, drops, first_full_budget, mean_coverage

ROOT = Path(__file__).resolve().parents[1]


def _runner():
    spec = importlib.util.spec_from_file_location(
        "research_workflows", ROOT / "benchmarks/research_workflows.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["research_workflows"] = module
    spec.loader.exec_module(module)
    return module


def test_drops_reports_only_decreases() -> None:
    assert drops({100: 1, 200: 2, 300: 1, 400: 2, 500: 0}) == [(300, 2, 1), (500, 2, 0)]
    assert drops({100: 0, 200: 1, 300: 1}) == []


def test_first_full_budget_and_mean_coverage() -> None:
    curve = {100: 0, 200: 1, 300: 2, 400: 2}
    assert first_full_budget(curve, 2) == 300
    assert first_full_budget(curve, 3) is None
    assert mean_coverage(curve, 2) == pytest.approx((0 + 1 + 2 + 2) / 8)


def test_curve_inputs_are_validated() -> None:
    with pytest.raises(ValueError):
        mean_coverage({}, 2)
    with pytest.raises(ValueError):
        budgets(0, 100, 10)
    assert budgets(40, 100, 20) == [40, 60, 80, 100]


@pytest.fixture(scope="module")
def report() -> dict:
    return _runner().run()


def test_every_gold_sentence_is_in_exactly_one_chunk(report: dict) -> None:
    # run() raises StopIteration if a gold sentence is missing from the corpus.
    assert report["chunks"] == 20
    assert all(entry["oracle_tokens"] > 0 for entry in report["queries"].values())


def test_run_is_deterministic(report: dict) -> None:
    assert _runner().run() == report


def test_tenant_isolation_and_mismatch(report: dict) -> None:
    iso = report["isolation"]
    assert iso["mismatch_status"] == 403
    assert all(iso[mode]["foreign"] == 0 for mode in ("lexical", "semantic", "hybrid"))


def test_lexical_baseline_is_pinned(report: dict) -> None:
    """Pins today's behaviour so a retrieval change shows up as a visible diff, not a surprise."""
    lexical = {key: value["modes"]["lexical"] for key, value in report["queries"].items()}
    assert {key: item["first_full_budget"] for key, item in lexical.items()} == {
        "A": 1000,
        "B": 540,
        "C": 240,
        "D": 180,
    }
    assert {key: item["mean_coverage"] for key, item in lexical.items()} == {
        "A": 0.5625,
        "B": 0.6979,
        "C": 0.8906,
        "D": 0.8984,
    }
    assert lexical["A"]["archived_first_packed"] == 240
    assert "superseded_source_selected" in lexical["A"]["first_warning_budget"]


def test_unlabelled_correction_traps_are_pinned(report: dict) -> None:
    """A stale chunk packed without the chunk that corrects it; neither source carries a label."""
    lexical = {key: value["lexical"] for key, value in report["traps"].items()}
    assert (lexical["T1"]["unsafe_budgets"], lexical["T1"]["first"], lexical["T1"]["last"]) == (
        3,
        100,
        140,
    )
    assert (lexical["T2"]["unsafe_budgets"], lexical["T2"]["first"], lexical["T2"]["last"]) == (
        6,
        60,
        280,
    )
    # The only warnings present are the generic budget ones; none says the evidence is stale.
    assert lexical["T1"]["with_any_warning"] == 0
