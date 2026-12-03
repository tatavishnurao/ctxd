"""Inline the console into one HTML file (recorded mode by default off-localhost)."""

import re
from pathlib import Path

HERE = Path(__file__).resolve().parent


def build() -> str:
    html = (HERE / "index.html").read_text(encoding="utf-8")
    html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n', "", html)
    css = (HERE / "console.css").read_text(encoding="utf-8")
    html = html.replace('<link rel="stylesheet" href="console.css">', f"<style>\n{css}\n</style>")

    def inline(match: re.Match[str]) -> str:
        js = (HERE / match.group(1)).read_text(encoding="utf-8")
        return "<script>\n" + js.replace("</script", "<\\/script") + "\n</script>"

    return re.sub(r'<script src="([^"]+)"></script>', inline, html)


if __name__ == "__main__":
    out = HERE / "console.single.html"
    out.write_text(build(), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size} bytes)")
