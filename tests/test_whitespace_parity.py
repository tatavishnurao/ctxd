"""The dashboard and the Python evaluator must normalise packet text identically."""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest
from ctxd.app.evals.packet import normalize_whitespace

DASHBOARD = Path(__file__).resolve().parents[1] / "tools/dashboard/dashboard.js"
SAMPLES = [
    "plain  text\nwith\tmixed   spaces",
    "a\u0085b",  # NEL: str.split() splits on it, JavaScript \s does not
    "a\u001cb",  # file separator: same
    "a﻿b",  # BOM: JavaScript \s splits on it, str.split() does not
    "a b c　d",
    "a b c",
    "a᠎b",  # Mongolian vowel separator: neither treats it as whitespace
    "  leading and trailing  ",
    "﻿leading BOM",
    "trailing NEL\u0085",
]


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_python_and_dashboard_normalisation_agree() -> None:
    source = DASHBOARD.read_text(encoding="utf-8")
    match = re.search(r"^const WHITESPACE = (/.+/gu);$", source, re.MULTILINE)
    assert match, "dashboard.js must define const WHITESPACE"
    script = (
        f"const WHITESPACE = {match.group(1)};"
        "const out = JSON.parse(require('fs').readFileSync(0, 'utf8')).map("
        'text => text.replace(WHITESPACE, " ").replace(/^ +| +$/g, ""));'
        "process.stdout.write(JSON.stringify(out));"
    )
    result = subprocess.run(
        ["node", "-e", script],
        input=json.dumps(SAMPLES),
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(result.stdout) == [normalize_whitespace(text) for text in SAMPLES]


def test_normalisation_is_explicit_about_the_disputed_characters() -> None:
    assert normalize_whitespace("a\u0085b") == "a\u0085b"
    assert normalize_whitespace("a﻿b") == "a﻿b"
    assert normalize_whitespace("a  \n b") == "a b"
