"use strict";
/* PDF -> text, in the browser. pdf.js is loaded on demand from jsDelivr unless
 * ?pdfjs=<same-origin path ending in /> is given (for offline use). The extracted
 * text is what ctxd ingests; ctxd itself never sees the PDF. */
(function () {
  const DEFAULT_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/";
  let lib = null;
  async function load() {
    if (lib) return lib;
    const q = new URLSearchParams(location.search).get("pdfjs");
    const base = q || DEFAULT_BASE;
    const url = new URL(base + "pdf.min.mjs", location.href).href;
    lib = await import(url);
    lib.GlobalWorkerOptions.workerSrc = new URL(base + "pdf.worker.min.mjs", location.href).href;
    return lib;
  }
  async function extract(file) {
    const pdfjs = await load();
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const content = await (await doc.getPage(p)).getTextContent();
      const lines = [];
      let y = null, line = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const ny = Math.round(item.transform[5]);
        if (y !== null && Math.abs(ny - y) > 2) { lines.push(line.join(" ")); line = []; }
        y = ny; if (item.str.trim()) line.push(item.str.trim());
      }
      if (line.length) lines.push(line.join(" "));
      pages.push(lines.filter(Boolean).join("\n"));
    }
    const text = pages.join("\n\n").trim();
    if (text.replace(/\s/g, "").length < 20) {
      throw new Error("No text layer found. This looks like a scanned PDF; OCR it first.");
    }
    return { text, pages: doc.numPages };
  }
  window.PdfText = { extract };
})();
