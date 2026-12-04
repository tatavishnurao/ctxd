"use strict";
/* ctxd architecture strip. Components are the real ones in ctxd/app (names checked against the source).
 * A dot slides along the edges to the component that the current step uses. Styles live in console.css
 * (the page's CSP forbids inline style attributes); positions are SVG attributes. */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const X0 = 24, DX = 188, NW = 140, NH = 44, Y_ING = 36, Y_QRY = 124;
  const col = (i) => X0 + i * DX;
  const NODES = {
    upload:  { name: "Upload",       sub: "POST /v1/documents", x: col(0), y: Y_ING, tag: "API" },
    chunker: { name: "Chunker",      sub: "StructureAwareChunker", x: col(1), y: Y_ING, tag: "CPU" },
    tokens:  { name: "Token cost",   sub: "ApproximateTokenCounter", x: col(2), y: Y_ING, tag: "CPU" },
    index:   { name: "Index",        sub: "InMemoryDocumentStore", x: col(3), y: Y_ING, tag: "STORE" },
    query:   { name: "Query",        sub: "POST /v1/query", x: col(0), y: Y_QRY, tag: "API" },
    gate:    { name: "Tenant gate",  sub: "x-tenant-id = body", x: col(1), y: Y_QRY, tag: "AUTH" },
    retr:    { name: "Retriever",    sub: "", x: col(2), y: Y_QRY, tag: "CPU" },
    packer:  { name: "Packer",       sub: "ContextAssembler", x: col(3), y: Y_QRY, tag: "CPU" },
    packet:  { name: "Packet",       sub: "ContextPacket", x: col(4), y: Y_QRY, tag: "OUT" },
  };
  const cx = (k) => NODES[k].x + NW / 2, cy = (k) => NODES[k].y + NH / 2;
  const R = (k) => ({ x: NODES[k].x + NW, y: cy(k) }), L = (k) => ({ x: NODES[k].x, y: cy(k) });
  const MID_Y = 102;
  const EDGES = [
    { a: "upload", b: "chunker", label: "TEXT", pts: () => [R("upload"), L("chunker")] },
    { a: "chunker", b: "tokens", label: "CHUNKS", pts: () => [R("chunker"), L("tokens")] },
    { a: "tokens", b: "index", label: "COST", pts: () => [R("tokens"), L("index")] },
    { a: "query", b: "gate", label: "ASK", pts: () => [R("query"), L("gate")] },
    { a: "gate", b: "retr", label: "TENANT", pts: () => [R("gate"), L("retr")] },
    { a: "retr", b: "packer", label: "RANKED", pts: () => [R("retr"), L("packer")] },
    { a: "packer", b: "packet", label: "FITS", pts: () => [R("packer"), L("packet")] },
    { a: "index", b: "retr", label: "INDEX", pts: () => [{ x: cx("index"), y: NODES.index.y + NH }, { x: cx("index"), y: MID_Y }, { x: cx("retr"), y: MID_Y }, { x: cx("retr"), y: NODES.retr.y }], vert: true },
  ];
  const CHIPS = [["lexical", "BM25"], ["semantic", "cos"], ["hybrid", "RRF"]];
  const chipX = (i) => NODES.retr.x + 10 + i * 40;
  const chipPt = (i) => ({ x: chipX(i) + 17, y: NODES.retr.y + NH - 21 });
  /* what each step uses */
  const FOCUS = {
    load:    { at: "upload", on: ["upload"], say: "Upload: POST /v1/documents with tenant_id, source_path and text." },
    split:   { at: "chunker", on: ["chunker", "tokens"], say: "Chunker splits on structure; each chunk gets an estimated token cost." },
    ask:     { at: "query", on: ["query"], say: "Query: the question, top-k and the budget go in as one request." },
    rank:    { at: "retr", on: ["retr", "index"], say: "Retriever ranks the tenant's chunks from the index with the selected algorithm." },
    pack:    { at: "packer", on: ["packer"], say: "Packer takes ranked chunks whole, in order, and skips any that no longer fit." },
    compare: { at: "retr", on: ["retr", "packer"], say: "All three retrievers run on the same question; each packs at the same budget." },
    isolate: { at: "gate", on: ["gate"], say: "Tenant gate: the header tenant must equal the body tenant, else 403." },
    export:  { at: "packet", on: ["packet"], say: "Packet out: selected chunks, omitted candidates and warnings." },
  };

  let lastKey = "", tourId = 0, svg, dot, trail = [], onEls = {}, edgeEls = [], chipEls = [], sayEl, wrap, state = { at: "upload", pt: null }, raf = 0, token = 0;
  const reduced = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); if (parent) parent.append(e); return e; };
  const txt = (s, attrs, parent) => { const t = el("text", attrs, parent); t.textContent = s; return t; };
  const d = (pts) => pts.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join(" ");

  function mount(host, say) {
    wrap = host; sayEl = say;
    svg = el("svg", { viewBox: "0 0 940 196", role: "img", "aria-labelledby": "arch-t arch-d", class: "arch" });
    const title = el("title", { id: "arch-t" }, svg); title.textContent = "ctxd architecture";
    const desc = el("desc", { id: "arch-d" }, svg); desc.textContent = "Two lanes. Ingest: upload, chunker, token cost, index. Query: query, tenant gate, retriever, packer, packet. The index feeds the retriever. A dot marks the component the current step uses.";
    el("marker", { id: "arch-arrow", markerWidth: "8", markerHeight: "6", refX: "7", refY: "3", orient: "auto" }, svg).append(el("polygon", { points: "0 0, 8 3, 0 6", class: "arch-head" }));
    txt("INGEST", { x: X0, y: 22, class: "arch-eyebrow" }, svg);
    txt("QUERY", { x: X0, y: 110, class: "arch-eyebrow" }, svg);
    edgeEls = EDGES.map((e) => {
      const p = el("path", { d: d(e.pts()), class: "arch-edge", "marker-end": "url(#arch-arrow)" }, svg);
      return p;
    });
    EDGES.forEach((e) => {
      const pts = e.pts(); let mx, my;
      if (e.vert) { mx = (pts[1].x + pts[2].x) / 2; my = pts[1].y - 6; } else { mx = (pts[0].x + pts[1].x) / 2; my = pts[0].y - 8; }
      const w = e.label.length * 5 + 8;
      el("rect", { x: mx - w / 2, y: my - 9, width: w, height: 12, rx: 2, class: "arch-mask" }, svg);
      txt(e.label, { x: mx, y: my, "text-anchor": "middle", class: "arch-elabel" }, svg);
    });
    onEls = {};
    for (const [k, n] of Object.entries(NODES)) {
      const g = el("g", { class: "arch-node", "data-k": k }, svg); onEls[k] = g;
      el("rect", { x: n.x, y: n.y, width: NW, height: NH, rx: 6, class: "arch-box" }, g);
      el("rect", { x: n.x + 8, y: n.y + 6, width: n.tag.length * 5 + 8, height: 11, rx: 2, class: "arch-tagbox" }, g);
      txt(n.tag, { x: n.x + 12, y: n.y + 14.5, class: "arch-tag" }, g);
      txt(n.name, { x: n.x + NW - 8, y: n.y + 16, "text-anchor": "end", class: "arch-name" }, g);
      if (n.sub) txt(n.sub, { x: n.x + 8, y: n.y + 36, class: "arch-sub" }, g);
    }
    chipEls = CHIPS.map(([, t], i) => {
      const g = el("g", { class: "arch-chip" }, onEls.retr);
      el("rect", { x: chipX(i), y: NODES.retr.y + NH - 17, width: 34, height: 12, rx: 2, class: "arch-chipbox" }, g);
      txt(t, { x: chipX(i) + 17, y: NODES.retr.y + NH - 8, "text-anchor": "middle", class: "arch-chiptext" }, g);
      return g;
    });
    for (let i = 0; i < 6; i++) trail.push(el("circle", { r: 3 - i * 0.4, class: "arch-trail", opacity: 0 }, svg));
    dot = el("g", { class: "arch-dot" }, svg);
    el("circle", { r: 15, class: "arch-halo2" }, dot); el("circle", { r: 9, class: "arch-halo1" }, dot); el("circle", { r: 4.2, class: "arch-core" }, dot);
    host.replaceChildren(svg);
    const p = cx("upload"), q = cy("upload"); place({ x: p, y: q });
  }

  function place(p) { state.pt = p; dot.setAttribute("transform", `translate(${p.x} ${p.y})`); }
  function nodeBy(k) { return k === "retr" ? null : { x: cx(k), y: cy(k) }; }
  /* adjacency for travelling between components along real edges (either direction) */
  const ADJ = {}; EDGES.forEach((e, i) => { (ADJ[e.a] = ADJ[e.a] || []).push({ to: e.b, i, fwd: true }); (ADJ[e.b] = ADJ[e.b] || []).push({ to: e.a, i, fwd: false }); });
  function route(from, to) {
    if (from === to) return [];
    const prev = { [from]: null }, q = [from];
    while (q.length) { const u = q.shift(); if (u === to) break; for (const n of ADJ[u] || []) if (!(n.to in prev)) { prev[n.to] = { u, n }; q.push(n.to); } }
    const path = []; let c = to; while (prev[c]) { path.unshift(prev[c]); c = prev[c].u; }
    return path;
  }
  function polyline(from, to, chipI) {
    const path = route(from, to); const pts = [];
    pts.push(state.pt || { x: cx(from), y: cy(from) });
    for (const s of path) { let seg = EDGES[s.n.i].pts().map((p) => ({ ...p })); if (!s.n.fwd) seg = seg.reverse(); seg.forEach((p) => pts.push(p)); }
    const end = to === "retr" && chipI != null ? chipPt(chipI) : { x: cx(to), y: cy(to) };
    pts.push(end);
    return pts;
  }
  function tween(pts, ms) {
    cancelAnimationFrame(raf); const my = ++token;
    return new Promise((resolve) => {
      if (reduced() || pts.length < 2) { place(pts[pts.length - 1]); showTrail([]); resolve(); return; }
      const lens = []; let total = 0; for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); lens.push(l); total += l; }
      if (!total) { resolve(); return; }
      const dur = Math.min(ms || 1300, 260 + total * 2.1), t0 = performance.now(), hist = [];
      const at = (s) => { let a = s * total; for (let i = 0; i < lens.length; i++) { if (a <= lens[i] || i === lens.length - 1) { const f = lens[i] ? Math.min(1, a / lens[i]) : 1; return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f }; } a -= lens[i]; } return pts[pts.length - 1]; };
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      (function step(now) {
        if (my !== token) { resolve(); return; }
        const t = Math.min(1, (now - t0) / dur), p = at(ease(t)); place(p); hist.unshift(p); hist.length = Math.min(hist.length, 24); showTrail(hist);
        if (t < 1) raf = requestAnimationFrame(step); else { showTrail([]); resolve(); }
      })(t0);
    });
  }
  function showTrail(hist) { trail.forEach((c, i) => { const p = hist[(i + 1) * 3]; if (p) { c.setAttribute("cx", p.x); c.setAttribute("cy", p.y); c.setAttribute("opacity", String(0.5 - i * 0.08)); } else c.setAttribute("opacity", "0"); }); }

  function paint(step, algo) {
    const f = FOCUS[step]; const compare = step === "compare";
    for (const [k, g] of Object.entries(onEls)) g.classList.toggle("on", f.on.includes(k));
    const ai = CHIPS.findIndex((c) => c[0] === algo);
    chipEls.forEach((g, i) => g.classList.toggle("sel", compare ? true : i === ai));
    sayEl.textContent = f.say;
  }
  /* focus on a step: highlight, then slide the dot there */
  async function focus(step, algo, internal) {
    if (!svg) return; if (!internal) { tourId++; if (lastKey === step + "|" + algo) return; } lastKey = step + "|" + algo;
    paint(step, algo);
    const f = FOCUS[step]; const ai = Math.max(0, CHIPS.findIndex((c) => c[0] === algo));
    const from = state.at, to = f.at;
    state.at = to;
    if (step === "compare") {
      await tween(polyline(from, "retr", 0), 1100);
      if (state.at !== "retr") return;
      for (const i of [1, 2, ai]) { if (state.at !== "retr") return; await tween([state.pt, chipPt(i)], 520); }
    } else await tween(polyline(from, to, ai), 1300);
    keepVisible();
  }
  function keepVisible() { if (!wrap || !state.pt) return; const sc = wrap.scrollWidth / 940, x = state.pt.x * sc; if (x < wrap.scrollLeft + 40 || x > wrap.scrollLeft + wrap.clientWidth - 40) wrap.scrollLeft = Math.max(0, x - wrap.clientWidth / 2); }
  /* a tour of the whole path, for the "trace" button; purely visual, never changes the page state */
  async function tour(algo, onStep) {
    const my = ++tourId, order = ["load", "split", "ask", "rank", "pack", "compare", "isolate", "export"];
    for (const s of order) { if (my !== tourId) return; if (onStep) onStep(s); await focus(s, algo, true); if (my !== tourId) return; await new Promise((r) => setTimeout(r, reduced() ? 400 : 350)); }
    if (my === tourId) { lastKey = ""; if (onStep) onStep(null); }
  }
  function stopTour() { tourId++; lastKey = ""; }
  window.Arch = { mount, focus, tour, stopTour, steps: Object.keys(FOCUS) };
})();
