"""Coverage-versus-budget curves.

A packet is the top of a ranking cut to a token budget, so the question for a retrieval change is
not only "is the evidence ranked well" but "how much of it survives each budget". These helpers
summarise one curve: covered evidence items at each swept budget.
"""

from collections.abc import Mapping, Sequence

Curve = Mapping[int, int]


def drops(curve: Curve) -> list[tuple[int, int, int]]:
    """Budgets where a larger budget covered fewer items than the previous smaller one.

    Greedy whole-chunk packing is not monotone: a higher-ranked chunk that newly fits can use the
    space a smaller, relevant chunk needed. Returns (budget, previous_covered, covered).
    """
    found: list[tuple[int, int, int]] = []
    previous: int | None = None
    for budget in sorted(curve):
        covered = curve[budget]
        if previous is not None and covered < previous:
            found.append((budget, previous, covered))
        previous = covered
    return found


def first_full_budget(curve: Curve, total: int) -> int | None:
    """Smallest swept budget covering all `total` items, or None if none does."""
    for budget in sorted(curve):
        if curve[budget] >= total:
            return budget
    return None


def mean_coverage(curve: Curve, total: int) -> float:
    """Mean covered fraction across the swept budgets (area under the curve, normalised)."""
    if total <= 0 or not curve:
        raise ValueError("a curve needs at least one budget and a positive total")
    return sum(min(covered, total) for covered in curve.values()) / (total * len(curve))


def budgets(start: int, stop: int, step: int) -> Sequence[int]:
    if start <= 0 or step <= 0 or stop < start:
        raise ValueError("budgets need 0 < start <= stop and a positive step")
    return list(range(start, stop + 1, step))
