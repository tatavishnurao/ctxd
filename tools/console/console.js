"use strict";
/* ctxd console: upload documents (md, txt, pdf), run lexical / semantic / hybrid retrieval through ctxd,
 * and watch the budgeted packet form as dots. Nothing here ranks or packs on its own except the
 * slider preview, which is checked against the server's packet whenever the slider is released. */
(function () {
  const REC = window.CTXD_RECORDED;
  const REFERENCE_BUDGET = 100000;
  const ALGOS = ["lexical", "semantic", "hybrid"];
  const ALGO_LABEL = { lexical: "Lexical", semantic: "Semantic", hybrid: "Hybrid" };
  const ALGO_SUB = { lexical: "BM25 · keywords", semantic: "cosine · vectors", hybrid: "RRF · both ranks" };
  const STEPS = ["load", "split", "ask", "rank", "pack", "compare", "isolate", "export"];
  const STEP_NAME = { load: "Load", split: "Split", ask: "Ask", rank: "Rank", pack: "Pack", compare: "Compare", isolate: "Isolate", export: "Export" };
  const PALETTE = ["#4f8cff", "#ff7a3d", "#2fbf84", "#e8a317", "#b36bff", "#3ec1d3", "#f06292", "#9ccc65"];
  const STALE = "#b3263f", BRIGHT = "#f2f2f0", DIM = "#70706e";
  const SUPERSEDED = new Set(["archived", "superseded", "deprecated", "obsolete", "retired"]);
  const TOKEN = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const short = (s, n) => String(s).slice(0, n);
  const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const norm = (s) => s.replace(/\s+/gu, " ").trim();
  const tokenize = (text) => Array.from(text.matchAll(TOKEN), (m) => ({ t: m[0], at: m.index }));
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === "text") el.textContent = v;
      else if (k === "css") el.style.cssText = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }

  /* ---------------- state ---------------- */
  const S = {
    source: (new URLSearchParams(location.search).get("source") || (isLocal ? "live" : "recorded")) === "live" ? "live" : "recorded", api: "http://127.0.0.1:8000",
    docs: [], tenants: [], tenant: "", question: "", topK: 16, algo: "lexical", budget: 600, step: "load",
    runs: {}, ingested: false, embeddingVersion: null, version: null, phrases: "", pin: null, iso: null, busy: "", error: "",
    chunkIndex: {}, verify: {}, sweeping: null, recordedAt: null, corpus: 0, touring: false,
  };

  /* ---------------- backends ---------------- */
  class ApiError extends Error { constructor(m, status) { super(m); this.status = status; } }
  async function http(path, { tenant, body } = {}) {
    const headers = { "content-type": "application/json" };
    if (tenant) headers["x-tenant-id"] = tenant;
    let res;
    try { res = await fetch(S.api + path, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new ApiError(`Cannot reach ${S.api}. Is the API running with CTXD_CORS_ALLOW_ORIGINS='["${location.origin}"]'?`); }
    let data = null; try { data = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) throw new ApiError(typeof data?.detail === "string" ? data.detail : `HTTP ${res.status}`, res.status);
    return data;
  }
  const normPacket = (p) => ({
    budget: p.token_budget, used: p.context_tokens, retrieved: p.metadata.retrieved_candidate_count,
    selected: p.candidates.map((c) => c.source_id),
    omitted: p.metadata.omitted_candidates.map((o) => ({ rank: o.rank, id: o.source_id, cost: o.token_cost })),
    warnings: p.metadata.warnings || [],
    cands: p.candidates.map((c) => ({ id: c.source_id, cost: c.token_cost, score: c.relevance_score,
      sm: c.metadata.source_metadata || {}, path: c.metadata.source_path, start: c.metadata.start_line, end: c.metadata.end_line,
      extra: Object.fromEntries(Object.entries(c.metadata).filter(([k]) => k.endsWith("_rank") || k.startsWith("raw_"))) })),
  });
  const Live = {
    async ingest(docs) {
      S.version = (await http("/openapi.json")).info.version;
      const out = [];
      for (const d of docs) {
        const r = await http("/v1/documents", { tenant: d.tenant, body: { tenant_id: d.tenant, source_path: d.name,
          source_type: /\.md$/iu.test(d.name) ? "markdown" : "text", content: d.text, metadata: d.meta } });
        out.push(r.chunks.map((c) => ({ id: c.chunk_id, start: c.start_line, end: c.end_line, tok: c.token_count, hash: c.content_hash, text: c.content })));
      }
      try { S.embeddingVersion = (await http("/v1/index/semantic-statistics", { tenant: docs[0].tenant })).embedding_version; } catch (e) { S.embeddingVersion = null; }
      return out;
    },
    async query(tenant, question, mode, budget, asTenant, topK) {
      const r = await http("/v1/query", { tenant: asTenant || tenant, body: { tenant_id: asTenant || tenant, query: question, top_k: topK || S.topK, max_context_tokens: budget, retrieval_mode: mode } });
      return normPacket(r.context);
    },
  };
  const Recorded = {
    async ingest() { S.version = REC.ctxd_version; S.embeddingVersion = REC.embedding_version; return REC.docs.map((d) => d.chunks); },
    async query(tenant, question, mode, budget) {
      const p = REC.queries[tenant]?.[mode]?.[String(budget)];
      if (!p) throw new ApiError("not recorded", 0);
      return p;
    },
  };
  const backend = () => (S.source === "live" ? Live : Recorded);

  /* ---------------- documents ---------------- */
  let docSeq = 0;
  function parseMeta(name, text) {
    const r = window.AuditParser.parseMetadata(name, text);
    return r.metadata;
  }
  function addDoc({ name, text, tenant, kind, pages }) {
    const meta = parseMeta(name, text);
    S.docs.push({ key: `d${++docSeq}`, name, text, tenant, kind, pages, meta, chunks: null });
    S.ingested = false; S.runs = {}; S.chunkIndex = {};
  }
  const tenantDocs = (t) => S.docs.filter((d) => d.tenant === t);
  function addTenant(t) { t = t.trim(); if (t && !S.tenants.includes(t)) S.tenants.push(t); if (!S.tenant) S.tenant = t; }
  async function readFiles(files) {
    if (!S.tenant) addTenant("default"); /* files must belong to a tenant; make one rather than drop them silently */
    for (const f of files) {
      try {
        if (/\.pdf$/iu.test(f.name)) {
          S.busy = `Reading ${f.name}`; render();
          const r = await window.PdfText.extract(f);
          addDoc({ name: f.name, text: r.text, tenant: S.tenant, kind: "pdf", pages: r.pages });
        } else if (/\.(md|txt)$/iu.test(f.name)) addDoc({ name: f.name, text: await f.text(), tenant: S.tenant, kind: "text" });
        else throw new Error(`${f.name}: only .md, .txt and .pdf.`);
      } catch (e) { S.error = String(e.message || e); }
    }
    S.busy = ""; render();
  }
  async function loadSample() {
    S.docs = []; S.tenants = []; S.tenant = ""; S.runs = {}; S.ingested = false;
    if (S.source === "recorded") {
      for (const d of REC.docs) { addTenant(d.tenant); S.docs.push({ key: `d${++docSeq}`, name: d.name, text: d.chunks.map((c) => c.text).join("\n"), tenant: d.tenant, kind: "text", meta: d.meta, chunks: null }); }
    } else {
      const man = await (await fetch("../audit/sample/manifest.json")).json();
      for (const d of man.documents) { addTenant(d.tenant_id); addDoc({ name: d.source_path, text: await (await fetch("../audit/sample/" + d.file)).text(), tenant: d.tenant_id, kind: "text" }); }
    }
    S.tenant = S.tenants[0]; S.question = ticketFor(S.tenant);
    S.phrases = S.source === "recorded" ? SAMPLE_PHRASES.join("\n") : SAMPLE_PHRASES.join("\n");
  }
  const SAMPLE_PHRASES = ["Reprocess only after the master data correction is confirmed and the duplicate check shows no existing accounting document.",
    "Eastfield supplier invoices must not be reprocessed without written approval from the plant controller.",
    "The remap job finished with a partial result: eleven supplier records were left without payment terms."];
  function ticketFor(t) { return S.source === "recorded" ? (REC.tickets[t] || "") : (S.sampleTickets?.[t] || ""); }

  /* ---------------- derived views ---------------- */
  const colorOfDoc = (d, i) => (SUPERSEDED.has(String(d.meta.status || "").toLowerCase()) || d.meta.superseded_by) ? STALE : PALETTE[i % PALETTE.length];
  function indexChunks() {
    S.chunkIndex = {};
    S.docs.forEach((d, di) => (d.chunks || []).forEach((c) => {
      S.chunkIndex[c.id] = { ...c, doc: d, tenant: d.tenant, path: d.name, color: colorOfDoc(d, di), stale: colorOfDoc(d, di) === STALE };
    }));
  }
  const phrasesList = () => S.phrases.split("\n").map((s) => norm(s)).filter(Boolean);
  const rankingOf = (algo) => S.runs[algo]?.ref?.cands || null;
  /* a run is only comparable to others if it answered the same question, tenant, top-k and corpus */
  const curSig = () => JSON.stringify([S.tenant, S.question, S.topK, S.corpus]);
  const runState = (a) => { const r = S.runs[a]; return !r ? "none" : r.err ? "error" : r.sig === curSig() ? "fresh" : "stale"; };
  const runWhy = (a) => { const r = S.runs[a]; if (!r || !r.ref) return ""; const bits = []; if (r.q.tenant !== S.tenant) bits.push(`tenant ${r.q.tenant}`); if (r.q.question !== S.question) bits.push(`question "${short(r.q.question, 40)}${r.q.question.length > 40 ? "…" : ""}"`); if (r.q.topK !== S.topK) bits.push(`top-k ${r.q.topK}`); if (r.q.corpus !== S.corpus) bits.push("an earlier ingest"); return bits.join(" · "); };
  const totalOf = (rows) => rows.reduce((a, r) => a + r.cost, 0);
  function pack(rows, budget) {
    let used = 0; const sel = new Set();
    const decided = rows.map((r, i) => { const left = budget - used; const on = r.cost <= left; if (on) { used += r.cost; sel.add(r.id); } return { ...r, n: i + 1, on, left }; });
    return { used, sel, rows: decided };
  }
  function evidenceOf(ids) {
    return phrasesList().map((ph) => {
      const hit = Object.values(S.chunkIndex).find((c) => c.tenant === S.tenant && norm(c.text).toLowerCase().includes(ph.toLowerCase()));
      return { phrase: ph, chunk: hit, got: !!hit && ids.has(hit.id) };
    });
  }
  function view(algo, budget) {
    const rows = rankingOf(algo); if (!rows) return null;
    const p = pack(rows, budget), ev = evidenceOf(p.sel);
    const stale = p.rows.some((r) => r.on && S.chunkIndex[r.id]?.stale);
    const server = S.verify[`${algo}:${budget}:${S.runs[algo].sig}`];
    return { algo, budget, rows: p.rows, used: p.used, sel: p.sel, ev, got: ev.filter((e) => e.got).length, stale, server, old: runState(algo) === "stale" };
  }
  const cur = () => view(S.algo, S.budget);
  const cmpView = (a) => { const v = view(a, S.budget); return v && !v.old ? v : null; };
  function pasteAll() { return tenantDocs(S.tenant).reduce((a, d) => a + (d.chunks || []).reduce((x, c) => x + c.tok, 0), 0); }

  /* ---------------- actions ---------------- */
  async function guard(label, fn) {
    S.busy = label; S.error = ""; render();
    try { await fn(); } catch (e) { S.error = String(e.message || e); }
    S.busy = ""; render();
  }
  async function ingest() {
    await guard("Ingesting", async () => {
      const results = await backend().ingest(S.docs);
      S.docs.forEach((d, i) => { d.chunks = results[i]; });
      indexChunks(); S.ingested = true; S.corpus += 1; S.runs = {}; S.verify = {};
      buildDots(); S.step = "split"; sync();
    });
  }
  async function runAlgo(a, sig, q) {
    try { S.runs[a] = { ref: await backend().query(q.tenant, q.question, a, REFERENCE_BUDGET, undefined, q.topK), sig, q }; }
    catch (e) { S.runs[a] = { err: e.status === 503 ? "the embedding model is unavailable on this server" : String(e.message), sig, q }; }
  }
  function afterRuns() {
    if (!S.runs[S.algo]?.ref) { const ok = ALGOS.find((x) => S.runs[x]?.ref); if (ok) S.algo = ok; }
    const total = totalOf(rankingOf(S.algo) || []); if (total) S.budget = Math.min(Math.max(1, S.budget), total);
  }
  /* all three, on one question: the only way to guarantee a full, comparable set */
  async function run() {
    await guard("Running three algorithms", async () => {
      if (!S.ingested) throw new Error("Ingest first.");
      const sig = curSig(), q = { tenant: S.tenant, question: S.question, topK: S.topK, corpus: S.corpus };
      S.runs = {}; S.verify = {};
      for (const a of ALGOS) await runAlgo(a, sig, q);
      afterRuns(); await verifyBudget(true); S.step = "rank"; sync();
    });
  }
  /* one algorithm: other runs stay as they were, marked stale if they answered something else */
  async function runOne(a) {
    await guard(`Running ${ALGO_LABEL[a].toLowerCase()}`, async () => {
      if (!S.ingested) throw new Error("Ingest first.");
      const sig = curSig(), q = { tenant: S.tenant, question: S.question, topK: S.topK, corpus: S.corpus };
      await runAlgo(a, sig, q); S.algo = a;
      if (!S.runs[a].ref) throw new Error(`${ALGO_LABEL[a]}: ${S.runs[a].err}`);
      afterRuns(); await verifyBudget(true, a); S.step = "rank"; sync();
    });
  }
  async function verifyBudget(silent, only) {
    if (!S.ingested) return;
    for (const a of ALGOS) {
      const r = S.runs[a]; if (!r?.ref || (only && a !== only)) continue;
      const key = `${a}:${S.budget}:${r.sig}`;
      try {
        const srv = await backend().query(r.q.tenant, r.q.question, a, S.budget, undefined, r.q.topK);
        const mine = pack(r.ref.cands, S.budget);
        const same = srv.used === mine.used && srv.selected.length === mine.sel.size && srv.selected.every((id) => mine.sel.has(id));
        S.verify[key] = { ok: same, srv, previewUsed: mine.used };
      } catch (e) { S.verify[key] = { ok: null, why: e.status === 0 ? "not recorded at this budget" : String(e.message) }; }
    }
    if (!silent) render();
  }
  let vt = null;
  function setBudget(b, commit) {
    S.budget = Math.max(1, Math.round(Number(b) || 1)); layoutAll(); retarget(false); renderBudgetBar(); renderStep();
    clearTimeout(vt); if (commit) vt = setTimeout(() => verifyBudget(false), 150);
  }
  async function askAsOther() {
    const other = S.tenants.find((t) => t !== S.tenant); if (!other) throw new Error("Add a second tenant.");
    const p = await backend().query(S.tenant, S.question, "lexical", S.budget, other);
    S.iso = { asked: other, packet: p };
  }
  function sync() { layoutAll(); retarget(false); location.hash = `#/${S.step}`; render(); }

  /* ---------------- dots ---------------- */
  let dots = [], K = 1, N = 0, byChunk = {};
  const cv = $("cv"), ctx = cv.getContext("2d");
  let W = 900, G = 9, M = 20, DPR = 1, CH = 320, LAY = null, tgt = null;
  let X = new Float32Array(0), Y = new Float32Array(0), CR, CG, CB, TR, TG, TB, FA, SA, RS, TFA, TSA, TRS, START;
  function buildDots() {
    const all = Object.values(S.chunkIndex), total = all.reduce((a, c) => a + c.tok, 0);
    K = Math.max(1, Math.ceil(total / 4200)); dots = []; byChunk = {};
    const marks = phrasesList().map((p) => p.toLowerCase());
    all.forEach((c) => {
      const toks = tokenize(c.text), lower = c.text.toLowerCase(), spans = [];
      marks.forEach((m, i) => { const at = lower.indexOf(m); if (at >= 0) spans.push([at, at + m.length, i]); });
      c.toks = toks;
      for (let a = 0; a < toks.length; a += K) {
        const grp = toks.slice(a, a + K), ev = grp.some((t) => spans.some((s) => t.at >= s[0] && t.at < s[1]));
        (byChunk[c.id] = byChunk[c.id] || []).push(dots.length);
        dots.push({ chunk: c.id, tenant: c.tenant, k: a, n: grp.length, t: grp.slice(0, 5).map((x) => x.t).join(" ") + (grp.length > 5 ? " …" : ""), ev });
      }
    });
    N = dots.length;
    const alloc = (n, v) => new Float32Array(n).fill(v);
    X = new Float32Array(N); Y = new Float32Array(N);
    [CR, CG, CB, TR, TG, TB, FA, SA, TFA, TSA, START] = Array.from({ length: 11 }, () => new Float32Array(N));
    RS = alloc(N, 1); TRS = alloc(N, 1);
    for (let i = 0; i < N; i++) { X[i] = Math.random() * W; Y[i] = Math.random() * 200; FA[i] = 0.6; CR[i] = CG[i] = CB[i] = 200; }
  }
  function newLay() { return { px: new Float32Array(N).fill(NaN), py: new Float32Array(N).fill(NaN), col: new Array(N).fill(null), fa: new Float32Array(N), sa: new Float32Array(N), rs: new Float32Array(N).fill(1), labels: [], extras: [], H: 120 }; }
  const place = (L, i, x, y) => { L.px[i] = x; L.py[i] = y; };
  const sty = (L, i, c, fa, sa, rs) => { L.col[i] = c; L.fa[i] = fa; L.sa[i] = sa; L.rs[i] = rs || 1; };
  const dotsOf = (id) => byChunk[id] || [];
  function shelf(L, blocks, y0, paint) {
    let x = M, y = y0, rowH = 0; const gx = 26, labelH = 40;
    blocks.forEach((b) => {
      const n = b.idx.length; let cols = Math.max(6, Math.ceil(Math.sqrt(n * 1.8)));
      cols = Math.min(cols, Math.max(4, Math.floor((W - 2 * M) / G)));
      const rows = Math.ceil(n / cols), bw = cols * G;
      if (x + bw > W - M + 0.5 && x > M) { x = M; y += rowH + 22; rowH = 0; }
      b.idx.forEach((di, k) => { place(L, di, x + (k % cols) * G + G / 2, y + labelH + Math.floor(k / cols) * G + G / 2); paint(di, b); });
      L.labels.push({ x, y: y + 12, w: bw + gx - 6, text: b.label, sub: b.sub, color: b.labelColor || "#e6e6e3" });
      rowH = Math.max(rowH, labelH + rows * G); x += bw + gx;
    });
    return y + rowH;
  }
  const head = (L, text, y, color) => L.labels.push({ x: M, y, text, sub: "", color: color || "#e6e6e3", head: true, w: W - 2 * M });
  const nm = (c) => c.path.length > 24 ? c.path.slice(0, 23) + "…" : c.path;
  function layoutFor(step) {
    const L = newLay(); if (!N) return L;
    const chunks = Object.values(S.chunkIndex), v = cur();
    const blocksFor = (t, perChunk) => {
      const out = [];
      S.docs.filter((d) => d.tenant === t).forEach((d) => {
        const di = S.docs.indexOf(d), col = colorOfDoc(d, di), st = col === STALE;
        const cs = (d.chunks || []);
        if (perChunk) cs.forEach((c) => out.push({ idx: dotsOf(c.id), label: nm({ path: d.name }), sub: `lines ${c.start}–${c.end} · ${c.tok} tok`, color: col, labelColor: st ? "#ff6f88" : null }));
        else out.push({ idx: cs.flatMap((c) => dotsOf(c.id)), label: nm({ path: d.name }), sub: `${cs.reduce((a, c) => a + c.tok, 0)} tok · ${cs.length} chunk${cs.length === 1 ? "" : "s"}${d.kind === "pdf" ? " · pdf" : ""}${st ? " · " + (d.meta.status || "superseded") : ""}`, color: col, labelColor: st ? "#ff6f88" : null });
      });
      return out;
    };
    const lanes = (perChunk, tenantStyle) => {
      let y = 8;
      S.tenants.forEach((t, ti) => {
        if (ti > 0) L.extras.push({ type: "rule", y: y - 10 });
        head(L, tenantStyle ? `${t} · x-tenant-id: ${t}` : t, y + 14, "#4fd1c5"); y += 34;
        y = shelf(L, blocksFor(t, perChunk), y, (di, b) => {
          if (tenantStyle) { const hit = S.iso && S.iso.packet.selected.includes(dots[di].chunk); sty(L, di, hit ? BRIGHT : (ti ? "#e8a317" : "#4fd1c5"), hit ? 1 : 0.5, 0, hit ? 1.3 : 1); }
          else sty(L, di, dots[di].ev && S.ingested && step !== "load" && step !== "split" ? BRIGHT : b.color, 1, 0, dots[di].ev && step !== "load" && step !== "split" ? 1.4 : 1);
        }) + 30;
      });
      L.H = Math.ceil(y);
    };
    const parkOthers = (y, ids) => {
      const idx = []; dots.forEach((d, i) => { if (!ids.has(i)) idx.push(i); });
      if (!idx.length) return y; const s = G * 0.6, cols = Math.max(8, Math.floor(Math.min(40, (W - 2 * M) / s)));
      idx.forEach((di, k) => { place(L, di, M + (k % cols) * s, y + Math.floor(k / cols) * s); sty(L, di, DIM, 0.28, 0, 0.6); });
      L.labels.push({ x: M, y: y - 16, text: "not retrieved for this tenant", sub: "", color: DIM, w: W });
      return y + Math.ceil(idx.length / cols) * s;
    };
    const audited = new Set(); dots.forEach((d, i) => { if (d.tenant === S.tenant) audited.add(i); });
    if (step === "load") lanes(false, false);
    else if (step === "split") lanes(true, false);
    else if (step === "isolate") lanes(true, true);
    else if (step === "compare") { L.H = 0; }
    else if (!v) { lanes(true, false); }
    else if (step === "ask" || step === "rank") {
      head(L, `${S.tenant} · ${ALGO_LABEL[S.algo].toLowerCase()} ranking`, 24);
      const blocks = v.rows.map((r) => { const c = S.chunkIndex[r.id]; return { idx: dotsOf(r.id), label: `#${r.n} ${nm(c)}`, sub: `${S.algo === "lexical" ? "bm25" : S.algo === "semantic" ? "cos" : "rrf"} ${Number(r.score).toFixed(S.algo === "hybrid" ? 4 : 2)} · ${r.cost} tok`, color: c.color, labelColor: c.stale ? "#ff6f88" : null }; });
      const e = shelf(L, blocks, 38, (di, b) => sty(L, di, dots[di].ev ? BRIGHT : b.color, 1, 0, dots[di].ev ? 1.4 : 1));
      const used = new Set(); v.rows.forEach((r) => dotsOf(r.id).forEach((i) => used.add(i)));
      L.H = Math.ceil(parkOthers(e + 52, used) + 16);
    } else { // pack, export
      head(L, `packet · ${fmt(v.used)} of ${fmt(S.budget)} estimated tokens · ${S.algo}`, 24);
      const cap = Math.ceil(S.budget / K), cols = Math.max(8, Math.min(Math.floor((W - 2 * M) / G), Math.ceil(Math.sqrt(cap * (W > 700 ? 6 : 2.4)))));
      const rowsN = Math.ceil(cap / cols), fx = M, fy = 42;
      L.extras.push({ type: "frame", x: fx - 6, y: fy - 6, w: cols * G + 12, h: rowsN * G + 12 });
      let k = 0; const used = new Set();
      v.rows.filter((r) => r.on).forEach((r) => dotsOf(r.id).forEach((di) => { place(L, di, fx + (k % cols) * G + G / 2, fy + Math.floor(k / cols) * G + G / 2); k++; used.add(di); const c = S.chunkIndex[r.id]; sty(L, di, dots[di].ev ? BRIGHT : c.color, 1, 0, dots[di].ev ? 1.5 : 1); }));
      let y = fy + rowsN * G + 36; const sk = v.rows.filter((r) => !r.on);
      if (sk.length) {
        head(L, "skipped · whole chunks that did not fit", y);
        const blocks = sk.map((r) => { const c = S.chunkIndex[r.id]; return { idx: dotsOf(r.id), label: `#${r.n} ${nm(c)}`, sub: `skipped: ${r.cost} > ${r.left} left`, color: c.color, labelColor: "#bdbdba" }; });
        y = shelf(L, blocks, y + 14, (di, b) => { used.add(di); sty(L, di, dots[di].ev ? BRIGHT : b.color, 0, 0.95, dots[di].ev ? 1.5 : 1); }) + 30;
      }
      L.H = Math.ceil(parkOthers(y + 10, used) + 16);
    }
    return L;
  }
  function layoutAll() { LAY = layoutFor(S.step); sizeCanvas(Math.max(LAY.H, S.step === "compare" ? 0 : 160)); }
  function sizeCanvas(hh) { CH = hh; cv.width = Math.floor(W * DPR); cv.height = Math.floor(hh * DPR); cv.style.height = hh + "px"; cv.hidden = hh <= 0; }
  function retarget(instant) {
    if (!LAY || !N) return; const now = performance.now();
    for (let i = 0; i < N; i++) {
      const c = rgb(LAY.col[i] || DIM); TR[i] = c[0]; TG[i] = c[1]; TB[i] = c[2]; TFA[i] = LAY.fa[i]; TSA[i] = LAY.sa[i]; TRS[i] = LAY.rs[i];
      START[i] = instant || RM ? 0 : now + Math.random() * 280;
      if (instant || RM) { CR[i] = TR[i]; CG[i] = TG[i]; CB[i] = TB[i]; FA[i] = TFA[i]; SA[i] = TSA[i]; RS[i] = TRS[i]; if (!Number.isNaN(LAY.px[i])) { X[i] = LAY.px[i]; Y[i] = LAY.py[i]; } }
    }
    modeAt = now;
  }
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let modeAt = 0, last = performance.now();
  function fit(s, w) { if (!w || ctx.measureText(s).width <= w) return s; while (s.length > 3 && ctx.measureText(s + "…").width > w) s = s.slice(0, -1); return s + "…"; }
  function frame(now) {
    requestAnimationFrame(frame);
    if (cv.hidden || !LAY || !N) return;
    const dt = Math.min(50, now - last); last = now; const k = RM ? 1 : 1 - Math.exp(-dt / 150);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = "#161616"; ctx.fillRect(0, 0, W, CH);
    LAY.extras.forEach((e) => { ctx.strokeStyle = "rgba(242,242,240,.28)"; ctx.lineWidth = 1;
      if (e.type === "frame") { ctx.setLineDash([4, 4]); ctx.strokeRect(e.x, e.y, e.w, e.h); ctx.setLineDash([]); }
      if (e.type === "rule") { ctx.beginPath(); ctx.moveTo(M, e.y); ctx.lineTo(W - M, e.y); ctx.stroke(); } });
    const r0 = G * 0.3, pin = S.pin;
    for (let i = 0; i < N; i++) {
      if (now >= START[i]) {
        const tx = Number.isNaN(LAY.px[i]) ? X[i] : LAY.px[i], ty = Number.isNaN(LAY.py[i]) ? Y[i] : LAY.py[i];
        X[i] += (tx - X[i]) * k; Y[i] += (ty - Y[i]) * k;
        CR[i] += (TR[i] - CR[i]) * k; CG[i] += (TG[i] - CG[i]) * k; CB[i] += (TB[i] - CB[i]) * k;
        FA[i] += (TFA[i] - FA[i]) * k; SA[i] += (TSA[i] - SA[i]) * k; RS[i] += (TRS[i] - RS[i]) * k;
      }
      const dim = pin && dots[i].chunk !== pin ? 0.3 : 1, rad = Math.max(0.6, r0 * RS[i]), col = `${CR[i] | 0},${CG[i] | 0},${CB[i] | 0}`;
      if (FA[i] > 0.02) { ctx.fillStyle = `rgba(${col},${FA[i] * dim})`; ctx.beginPath(); ctx.arc(X[i], Y[i], rad, 0, 6.2832); ctx.fill(); }
      if (SA[i] > 0.02) { ctx.strokeStyle = `rgba(${col},${SA[i] * dim})`; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(X[i], Y[i], rad, 0, 6.2832); ctx.stroke(); }
    }
    const la = RM ? 1 : Math.min(1, Math.max(0, (now - modeAt - 350) / 450)); ctx.textBaseline = "top";
    LAY.labels.forEach((l) => { ctx.globalAlpha = la; ctx.fillStyle = l.color; ctx.font = (l.head ? "600 13px" : "600 12px") + " ui-monospace,SFMono-Regular,Consolas,monospace";
      ctx.fillText(fit(l.text, l.w), l.x, l.y - (l.head ? 10 : 0));
      if (l.sub) { ctx.fillStyle = DIM; ctx.font = "11px ui-monospace,SFMono-Regular,Consolas,monospace"; ctx.fillText(fit(l.sub, l.w), l.x, l.y + 16); } });
    ctx.globalAlpha = 1;
  }
  function nearest(mx, my) { let best = -1, bd = 64; for (let i = 0; i < N; i++) { if (FA[i] < 0.02 && SA[i] < 0.02) continue; const dx = X[i] - mx, dy = Y[i] - my, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } } return best; }
  const tip = $("tip");
  cv.addEventListener("pointermove", (e) => {
    const r = cv.getBoundingClientRect(), i = nearest(e.clientX - r.left, e.clientY - r.top);
    if (i < 0) { tip.style.display = "none"; return; }
    const d = dots[i], c = S.chunkIndex[d.chunk], v = cur(), row = v && v.rows.find((x) => x.id === d.chunk);
    const lines = [`<b>${esc(d.t)}</b>`, `${d.n > 1 ? `${d.n} tokens (1 dot = ${K}) from #${d.k + 1}` : `token ${d.k + 1} of ${c.tok}`} · ${esc(c.tenant)} / ${esc(c.path)} lines ${c.start}–${c.end}`];
    if (row) lines.push(`rank #${row.n} (${S.algo})${S.step === "pack" ? ` · at budget ${S.budget}: ${row.on ? "packed" : "skipped"}` : ""}`);
    if (d.ev) lines.push("must-have line");
    if (c.stale) lines.push(`<span class="bad">source labelled ${esc(c.doc.meta.status || "superseded")}</span>`);
    tip.innerHTML = lines.join("<br>"); tip.style.display = "block";
    tip.style.left = Math.min(Math.max(4, e.clientX - r.left + 14), r.width - tip.offsetWidth - 4) + "px"; tip.style.top = (e.clientY - r.top + 16) + "px";
  });
  cv.addEventListener("pointerleave", () => { tip.style.display = "none"; });
  cv.addEventListener("click", (e) => { const r = cv.getBoundingClientRect(), i = nearest(e.clientX - r.left, e.clientY - r.top); pinChunk(i >= 0 ? dots[i].chunk : null); });
  function pinChunk(id) { S.pin = id === S.pin ? null : id; renderPin(); }
  function renderPin() {
    const p = $("pin"); if (!S.pin) { p.hidden = true; return; }
    const c = S.chunkIndex[S.pin]; if (!c) { p.hidden = true; return; }
    const v = cur(), row = v && v.rows.find((r) => r.id === c.id), pre = h("pre"); let at = 0;
    const marks = []; phrasesList().forEach((ph) => { const i = c.text.toLowerCase().indexOf(ph.toLowerCase()); if (i >= 0) marks.push([i, i + ph.length]); });
    marks.sort((a, b) => a[0] - b[0]); marks.forEach((m) => { if (m[0] >= at) { pre.append(c.text.slice(at, m[0]), h("mark", { text: c.text.slice(m[0], m[1]) })); at = m[1]; } }); pre.append(c.text.slice(at));
    p.hidden = false;
    p.replaceChildren(h("h3", {}, h("span", { text: `${c.tenant} / ${c.path} · lines ${c.start}–${c.end} · ${c.tok} tok` }), h("span", { class: "dim", text: (row ? `rank #${row.n} · ${row.on ? "packed" : "skipped"} at ${S.budget} · ` : "") + JSON.stringify(c.doc.meta) }), h("button", { type: "button", onclick: () => pinChunk(null), text: "close" })), pre);
  }

  /* ---------------- panels ---------------- */
  const pill = (t, cls) => h("span", { class: "chip " + (cls || ""), text: t });
  function table(heads, rows, numCols = []) {
    return h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, ...heads.map((t, i) => h("th", { class: numCols.includes(i) ? "num" : "", text: t })))),
      h("tbody", {}, ...rows.map((r) => h("tr", { class: r.cls || "" }, ...r.cells.map((c, i) => h("td", { class: numCols.includes(i) ? "num" : "" }, c)))))));
  }
  const scoreName = () => S.algo === "lexical" ? "BM25" : S.algo === "semantic" ? "cosine" : "RRF";
  const semanticNote = () => (S.embeddingVersion && /^fake/u.test(S.embeddingVersion)) ? "Semantic and hybrid ran on ctxd's hash test double (" + S.embeddingVersion + "): the mechanics are real, the similarity is not semantic." : "";

  const SVGNS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs, text) => { const e = document.createElementNS(SVGNS, tag); for (const [k, val] of Object.entries(attrs || {})) e.setAttribute(k, String(val)); if (text != null) e.textContent = text; return e; };
  const STAGES = { lexical: ["tokenize query", "BM25 per chunk", "sort, keep top-k"], semantic: ["embed query", "cosine vs chunk vectors", "sort, keep top-k"], hybrid: ["lexical rank + semantic rank", "RRF: 1/(60+rank) summed", "sort, keep top-k"] };
  /* retrieval as a picture: three stages, then one bar per ranked chunk (length = score, tick = token cost, hollow = skipped at this budget) */
  function rankDiagram(v) {
    const Wd = 760, rows = v.rows, top = rows.length ? Math.max(...rows.map((r) => Number(r.score))) || 1 : 1, Hh = 74 + rows.length * 20 + 8;
    const svg = sv("svg", { viewBox: `0 0 ${Wd} ${Hh}`, role: "img", "aria-label": `${ALGO_LABEL[S.algo]} retrieval: three stages, then the ranked chunks` , class: "rankdiag" });
    STAGES[S.algo].forEach((t, i) => { const x = 8 + i * 250;
      svg.append(sv("rect", { x, y: 8, width: 220, height: 36, rx: 6, class: "rd-stage" }), sv("text", { x: x + 10, y: 24, class: "rd-n" }, `0${i + 1}`), sv("text", { x: x + 34, y: 24, class: "rd-t" }, t),
        sv("text", { x: x + 34, y: 37, class: "rd-s" }, i === 0 ? (S.algo === "semantic" ? "query vector" : "query terms") : i === 1 ? "one score per chunk" : `${rows.length} candidates`));
      if (i < 2) svg.append(sv("path", { d: `M${x + 222} 26 L${x + 246} 26`, class: "rd-arrow" }));
    });
    svg.append(sv("text", { x: 8, y: 64, class: "rd-eyebrow" }, `RANKED · BAR = ${scoreName().toUpperCase()} · HOLLOW = SKIPPED AT BUDGET ${fmt(S.budget)}`));
    rows.forEach((r, i) => { const c = S.chunkIndex[r.id], y = 74 + i * 20, bw = Math.max(2, (Number(r.score) / top) * 420);
      svg.append(sv("text", { x: 8, y: y + 12, class: "rd-rank" }, String(r.n)), sv("text", { x: 30, y: y + 12, class: "rd-name" }, short(c.path, 26)));
      svg.append(sv("rect", { x: 220, y: y + 2, width: bw, height: 12, rx: 2, fill: r.on ? c.color : "none", stroke: c.color, "stroke-width": 1.2 }));
      svg.append(sv("text", { x: 220 + bw + 8, y: y + 12, class: "rd-cost" }, `${r.cost} tok · ${r.on ? "packed" : "skipped"}`));
    });
    return h("div", { class: "rankwrap" }, svg);
  }
  function staleBanner(a) {
    return h("p", { class: "note warn" }, `${ALGO_LABEL[a]} was run for ${runWhy(a) || "something else"}. `, h("button", { type: "button", disabled: !!S.busy, onclick: () => runOne(a), text: `Re-run ${ALGO_LABEL[a].toLowerCase()} for the current question` }));
  }
  /* one line per algorithm: never run, fresh for this question, or stale and why */
  function runStatus() {
    return h("ul", { class: "runstat plain" }, ...ALGOS.map((a) => { const st = runState(a); const word = { none: "not run", fresh: "this question", stale: "stale", error: "failed" }[st];
      return h("li", { class: "rs-" + st }, h("b", { text: ALGO_LABEL[a] }), h("span", { class: st === "stale" ? "bad" : st === "fresh" ? "ok" : "dim", text: word }),
        st === "stale" ? h("span", { class: "dim", text: "ran for " + runWhy(a) }) : null,
        st === "error" ? h("span", { class: "dim", text: S.runs[a].err }) : null,
        h("button", { type: "button", disabled: !S.ingested || !!S.busy, onclick: () => runOne(a), text: st === "fresh" ? "re-run" : "run" })); }));
  }
  const PANELS = {
    load() {
      const out = [];
      out.push(h("div", { class: "seg2" }, h("button", { type: "button", "aria-pressed": String(S.source === "recorded"), onclick: () => { S.source = "recorded"; S.docs = []; S.tenants = []; S.tenant = ""; S.ingested = false; S.runs = {}; render(); }, text: "Recorded sample" }),
        h("button", { type: "button", "aria-pressed": String(S.source === "live"), onclick: () => { S.source = "live"; S.docs = []; S.tenants = []; S.tenant = ""; S.ingested = false; S.runs = {}; render(); }, text: "Live ctxd API" })));
      if (S.source === "live") out.push(h("div", { class: "row" }, h("label", { for: "api" , text: "API origin (this machine only)" }), h("input", { id: "api", type: "url", value: S.api, spellcheck: "false", oninput: (e) => { S.api = e.target.value.trim(); }, onchange: (e) => { S.api = e.target.value.trim(); } })),
        h("p", { class: "note", text: "Start a disposable API with CTXD_CORS_ALLOW_ORIGINS as a JSON list holding this page's origin. Semantic and hybrid need CTXD_EMBEDDING_PROVIDER=model2vec." }));
      else out.push(h("p", { class: "note", text: "Recorded from a real run of ctxd " + REC.ctxd_version + " on a synthetic corpus. Uploading needs the live API: run this page from tools/ on your machine." }));
      const live = S.source === "live";
      out.push(h("div", { class: "row" },
        h("div", {}, h("label", { for: "tsel", text: "Tenant for new files" }), h("select", { id: "tsel", onchange: (e) => { S.tenant = e.target.value; S.question = S.question || ticketFor(S.tenant); render(); } }, ...S.tenants.map((t) => h("option", { value: t, selected: t === S.tenant, text: t })))),
        h("div", {}, h("label", { for: "tnew", text: "Add a tenant" }), h("span", { class: "inline" }, h("input", { id: "tnew", maxlength: "100", placeholder: "tenant-id", spellcheck: "false" }), h("button", { type: "button", onclick: () => { addTenant($("tnew").value); render(); }, text: "Add" })))));
      out.push(h("div", { id: "drop", class: "drop" + (live ? "" : " off"), ondragover: (e) => { e.preventDefault(); }, ondrop: (e) => { e.preventDefault(); if (live) readFiles(e.dataTransfer.files); } },
        h("p", { text: live ? "Drop .md, .txt or .pdf files here. They join the selected tenant." : "Upload is off in the recorded sample." }),
        h("label", { class: "button" + (live ? "" : " disabled"), for: "files", text: "Choose files" }),
        h("input", { id: "files", type: "file", accept: ".md,.txt,.pdf", multiple: true, class: "sr", disabled: !live, onchange: (e) => readFiles(e.target.files) })));
      out.push(h("div", { class: "pills" }, h("button", { type: "button", onclick: () => guard("Loading sample", async () => { if (S.source === "live") { S.sampleTickets = {}; const man = await (await fetch("../audit/sample/manifest.json")).json(); for (const t of man.tasks) S.sampleTickets[t.tenant_id] = t.question; } await loadSample(); }), text: "Load the synthetic sample" })));
      if (S.error) out.push(h("p", { class: "note bad", role: "alert", text: S.error }));
      const strays = S.docs.filter((d) => d.tenant !== S.tenant);
      if (S.source === "live" && S.tenant && strays.length) out.push(h("p", { class: "note warn" }, `${strays.length} listed file${strays.length === 1 ? " is" : "s are"} on another tenant. `, h("button", { type: "button", onclick: () => { strays.forEach((d) => { d.tenant = S.tenant; }); S.ingested = false; render(); }, text: `Move ${strays.length === 1 ? "it" : "all"} to ${S.tenant}` })));
      if (S.docs.length) out.push(table(["file", "tenant", "kind", "chars", "source labels (parsed)", ""], S.docs.map((d) => ({ cells: [d.name, h("select", { "aria-label": "tenant of " + d.name, onchange: (e) => { d.tenant = e.target.value; S.ingested = false; render(); }, disabled: !live }, ...S.tenants.map((t) => h("option", { value: t, selected: t === d.tenant, text: t }))), d.kind + (d.pages ? ` · ${d.pages}p` : ""), fmt(d.text.length), Object.entries(d.meta).map(([k, v]) => `${k}: ${v}`).join(" · ") || "none", h("button", { type: "button", disabled: !live, onclick: () => { S.docs = S.docs.filter((x) => x !== d); S.ingested = false; render(); }, text: "remove" })] })), [3]));
      out.push(h("p", {}, h("button", { type: "button", class: "primary", disabled: !S.docs.length || !!S.busy, onclick: ingest, text: S.ingested ? "Re-ingest" : `Ingest ${S.docs.length} file${S.docs.length === 1 ? "" : "s"}` })));
      if (S.docs.some((d) => d.kind === "pdf")) out.push(h("p", { class: "note", text: "PDF text is extracted in this browser with pdf.js (loaded on demand). ctxd receives text only." }));
      return out;
    },
    split() {
      const cs = Object.values(S.chunkIndex); if (!cs.length) return [h("p", { class: "note", text: "Ingest files first." })];
      return [table(["tenant", "source", "lines", "tokens", "hash", "source labels"], cs.map((c) => ({ cells: [c.tenant, c.path, `${c.start}–${c.end}`, String(c.tok), "#" + short(c.hash, 8), Object.entries(c.doc.meta).map(([k, v]) => `${k}: ${v}`).join(" · ") || "none"], cls: "" })), [3]),
        h("p", { class: "note", text: `Chunk cost is ctxd's estimate: words and punctuation marks. ${K > 1 ? `1 dot = ${K} tokens here.` : "1 dot = 1 token."}` })];
    },
    ask() {
      const out = [];
      out.push(h("label", { for: "q", text: `Question, asked as tenant ${S.tenant || "–"}` }), h("textarea", { id: "q", rows: "6", spellcheck: "false", oninput: (e) => { S.question = e.target.value; } }, S.question));
      out.push(h("div", { class: "row" }, h("div", {}, h("label", { for: "tk", text: "Candidates (top-k)" }), h("input", { id: "tk", type: "number", min: "1", max: "100", value: String(S.topK), onchange: (e) => { S.topK = Math.min(100, Math.max(1, Number(e.target.value) || 16)); } })),
        h("div", {}, h("label", { for: "tsel2", text: "Tenant under audit" }), h("select", { id: "tsel2", onchange: (e) => { S.tenant = e.target.value; S.question = ticketFor(S.tenant) || S.question; layoutAll(); retarget(false); render(); } }, ...S.tenants.map((t) => h("option", { value: t, selected: t === S.tenant, text: t }))))));
      out.push(h("label", { for: "ph", text: "Must-have lines (optional, one per line): marked in the dots and counted as coverage" }), h("textarea", { id: "ph", rows: "3", spellcheck: "false", oninput: (e) => { S.phrases = e.target.value; } }, S.phrases));
      out.push(h("div", { class: "runbar" },
        h("button", { type: "button", class: "primary", disabled: !S.ingested || !!S.busy, onclick: () => { if (S.ingested) { buildDots(); } run(); }, text: "Run all three" }),
        h("button", { type: "button", disabled: !S.ingested || !!S.busy, onclick: () => { if (S.ingested) { buildDots(); } runOne(S.algo); }, text: `Run ${ALGO_LABEL[S.algo].toLowerCase()} only` }),
        h("span", { class: "dim", text: "the algorithm is chosen above" })));
      out.push(runStatus());
      if (!S.ingested) out.push(h("p", { class: "note", text: "Ingest files in Load first." }));
      return out;
    },
    rank() {
      const v = cur(), out = [];
      if (v && v.old) out.push(staleBanner(S.algo));
      if (v) out.push(rankDiagram(v));
      const err = ALGOS.filter((a) => S.runs[a]?.err); if (err.length) out.push(h("p", { class: "note warn", text: err.map((a) => `${ALGO_LABEL[a]}: ${S.runs[a].err}`).join(" · ") }));
      if (!v) return [...out, h("p", { class: "note", text: "Run the question in Ask first." })];
      out.push(table(["#", "source", "lines", "tokens", scoreName(), "components"], v.rows.map((r) => { const c = S.chunkIndex[r.id]; const ex = rankingOf(S.algo).find((x) => x.id === r.id).extra || {};
        return { cells: [String(r.n), h("span", {}, c.path, c.stale ? pill("archived", "warn") : null), `${r.start}–${r.end}`, String(r.cost), Number(r.score).toFixed(S.algo === "hybrid" ? 5 : 3), Object.entries(ex).map(([k, val]) => `${k}=${typeof val === "number" ? Number(val).toFixed(3) : val}`).join(" · ")] }; }), [3, 4]));
      const note = semanticNote(); if (note && S.algo !== "lexical") out.push(h("p", { class: "note warn", text: note }));
      return out;
    },
    pack() {
      const v = cur(); if (!v) return [h("p", { class: "note", text: "Run the question in Ask first." })];
      const out = []; const sv = v.server; if (v.old) out.push(staleBanner(S.algo));
      out.push(table(["#", "source", "lines", "tokens", "decision"], v.rows.map((r) => ({ cls: r.on ? "" : "omit", cells: [String(r.n), S.chunkIndex[r.id].path, `${r.start}–${r.end}`, String(r.cost), r.on ? "packed" : `skipped: ${r.cost} > ${r.left} left`] })), [3]));
      const warns = (sv && sv.srv ? sv.srv.warnings : []); out.push(h("h3", { text: "Server warnings" }));
      out.push(warns.length ? h("ul", { class: "plain" }, ...warns.map((w) => h("li", {}, h("b", { text: w }), " ", WARN[w] || ""))) : h("p", { class: "dim", text: sv ? "none at this budget" : "not fetched yet at this budget" }));
      if (v.ev.length) { out.push(h("h3", { text: `Must-have lines · ${v.got} of ${v.ev.length} in the packet` })); out.push(h("ul", { class: "plain" }, ...v.ev.map((e) => h("li", {}, h("span", { class: e.got ? "ok" : "bad", text: e.got ? "present " : e.chunk ? "missing " : "not in corpus " }), short(e.phrase, 110))))); }
      const paste = pasteAll(), rows = rankingOf(S.algo), top3 = totalOf(rows.slice(0, 3));
      out.push(h("h3", { text: "Token ledger" }), table(["strategy", "tokens"], [{ cells: [`paste every ${S.tenant} document`, fmt(paste)] }, { cells: ["naive top-3 chunks", `${fmt(top3)}${top3 > S.budget ? ` (over by ${top3 - S.budget})` : ""}`] }, { cells: [`ctxd packet (${S.algo})`, fmt(v.used)] }], [1]));
      out.push(h("p", { class: "note", text: "Fewer tokens is not better answers; quality is not measured here." }));
      return out;
    },
    compare() {
      const views = ALGOS.map(cmpView); if (!ALGOS.some((a) => S.runs[a]?.ref)) return [h("p", { class: "note", text: "Run the question in Ask first." })];
      const out = [runStatus()];
      if (!views.some(Boolean)) return [...out, h("p", { class: "note warn", text: "Every run answered a different question, tenant or corpus than the one in Ask. Re-run to compare." })];
      out.push(h("div", { class: "cmpwrap" }, h("canvas", { id: "cmp", role: "img", "aria-label": "Packets at the same budget, one per algorithm that answered the current question" })));
      const ids = [...new Set(views.flatMap((v) => (v ? v.rows.map((r) => r.id) : [])))];
      out.push(table(["chunk", ...ALGOS.map((a) => ALGO_LABEL[a] + (runState(a) === "stale" ? " (stale)" : ""))], ids.map((id) => { const c = S.chunkIndex[id]; return { cells: [`${short(c.path, 26)} ${c.start}–${c.end} · ${c.tok} tok`, ...views.map((v, i) => { if (!v) return runState(ALGOS[i]) === "stale" ? "–" : "–"; const r = v.rows.find((x) => x.id === id); return r ? `#${r.n} ${r.on ? "packed" : "skipped"}` : "–"; })] }; })));
      const sets = views.map((v) => (v ? v.sel : null)), j = (x, y) => (x && y ? (() => { const u = new Set([...x, ...y]); let i = 0; x.forEach((q) => y.has(q) && i++); return u.size ? i / u.size : 1; })() : null);
      out.push(h("p", { class: "note", text: `Packed-set overlap (Jaccard) at budget ${S.budget}: lexical–semantic ${fmtJ(j(sets[0], sets[1]))} · lexical–hybrid ${fmtJ(j(sets[0], sets[2]))} · semantic–hybrid ${fmtJ(j(sets[1], sets[2]))}. Packed tokens: ${ALGOS.map((a, i) => `${a} ${views[i] ? fmt(views[i].used) : "–"}`).join(" · ")}. Only runs that answered the current question are compared.` }));
      const note = semanticNote(); if (note) out.push(h("p", { class: "note warn", text: note }));
      return out;
    },
    isolate() {
      const out = [h("p", { class: "lede", text: "Ask this tenant's question as another tenant, then check every returned chunk against what each tenant ingested." })];
      if (S.tenants.length < 2) return [...out, h("p", { class: "note", text: "Needs two tenants with documents." })];
      out.push(h("p", {}, h("button", { type: "button", class: "primary", disabled: !S.ingested || !!S.busy, onclick: () => guard("Asking as the other tenant", async () => { await askAsOther(); layoutAll(); retarget(false); }), text: `Ask ${S.tenant}'s question as ${S.tenants.find((t) => t !== S.tenant)}` })));
      if (S.iso) { const own = new Set(Object.values(S.chunkIndex).filter((c) => c.tenant === S.tenant).map((c) => c.id)); const ids = S.iso.packet.selected, crossed = ids.filter((i) => own.has(i)).length;
        out.push(h("p", { text: `${ids.length} chunk(s) returned for ${S.iso.asked} · ${crossed} belong to ${S.tenant}.` })); }
      const mm = S.source === "recorded" ? REC.isolation.mismatch : S.mismatch;
      out.push(h("p", {}, h("button", { type: "button", disabled: S.source === "recorded" || !S.ingested, onclick: () => guard("Sending a mismatched request", async () => { try { await http("/v1/query", { tenant: S.tenants.find((t) => t !== S.tenant), body: { tenant_id: S.tenant, query: "x" } }); S.mismatch = { status: 200, detail: "ACCEPTED: a mismatched request was not refused." }; } catch (e) { S.mismatch = { status: e.status, detail: e.message }; } }), text: "Send a mismatched request" })));
      if (mm) out.push(h("p", { class: "note", text: `Header ${mm.header || "other"} with body ${mm.body || S.tenant}: HTTP ${mm.status}, ${JSON.stringify(mm.detail)}.` }));
      out.push(h("p", { class: "note", text: "This shows data separation in retrieval. In development mode the header is trusted, so it is not access control; production needs an API key or JWT." }));
      return out;
    },
    export() {
      const v = cur(); if (!v) return [h("p", { class: "note", text: "Run the question in Ask first." })];
      return [h("p", {}, h("button", { type: "button", class: "primary", onclick: () => dl("ctxd-console.json", JSON.stringify(record(), null, 1), "application/json"), text: "Download JSON" }), " ", h("button", { type: "button", onclick: () => dl("ctxd-console.md", markdown(), "text/markdown"), text: "Download Markdown" })), h("pre", { text: markdown() })];
    },
  };
  const fmtJ = (x) => (x == null ? "–" : x.toFixed(2));
  const WARN = { top_candidate_dropped: "The rank-1 chunk did not fit the budget.", higher_ranked_skipped: "A lower-ranked chunk was packed while a higher-ranked one was skipped for size.", superseded_source_selected: "A packed chunk's source labels say archived or superseded; ctxd reports the label and does not verify it." };
  function record() {
    return { schema: "ctxd-console-v1", generated_at: new Date().toISOString(), source: S.source, recorded_at: S.source === "recorded" ? REC.recorded_at : null, ctxd_version: S.version, embedding_version: S.embeddingVersion,
      tenant: S.tenant, question: S.question, algorithm: S.algo, budget: S.budget, top_k: S.topK,
      documents: S.docs.map((d) => ({ tenant: d.tenant, name: d.name, kind: d.kind, meta: d.meta, chunks: (d.chunks || []).map((c) => ({ id: c.id, lines: [c.start, c.end], tokens: c.tok, hash: c.hash })) })),
      results: Object.fromEntries(ALGOS.map((a) => { const v = view(a, S.budget); return [a, v ? { stale_run: v.old, ranking: v.rows.map((r) => ({ rank: r.n, chunk: r.id, tokens: r.cost, score: r.score, packed: r.on })), packed_tokens: v.used, must_have_present: v.got, must_have_total: v.ev.length, server_verified: v.server ? v.server.ok : null, warnings: v.server && v.server.srv ? v.server.srv.warnings : [] } : (S.runs[a]?.err ? { error: S.runs[a].err } : null)]; })) };
  }
  function markdown() {
    const v = cur(), lines = [`# ctxd console run`, "", `Tenant ${S.tenant} · ${S.algo} · budget ${S.budget} · ctxd ${S.version || "?"}${S.source === "recorded" ? " · recorded sample" : ""}`, "", `- packed ${v.used} / ${S.budget} estimated tokens`, `- must-have lines present: ${v.ev.length ? `${v.got} of ${v.ev.length}` : "none set"}`, `- archived source packed: ${v.stale ? "yes" : "no"}`, ""];
    lines.push("| # | source | lines | tokens | decision |", "|---|---|---|---|---|", ...v.rows.map((r) => `| ${r.n} | ${S.chunkIndex[r.id].path} | ${r.start}-${r.end} | ${r.cost} | ${r.on ? "packed" : `skipped: ${r.cost} > ${r.left} left`} |`));
    const n = semanticNote(); if (n) lines.push("", `Note: ${n}`); return lines.join("\n");
  }
  function dl(name, text, type) { const url = URL.createObjectURL(new Blob([text], { type })); const a = h("a", { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }

  /* compare canvas: three static tanks, one per algorithm, same budget */
  function drawCompare() {
    const c = $("cmp"); if (!c) return; const wrap = c.parentElement, w = Math.floor(wrap.getBoundingClientRect().width) || W, narrow = w < 640;
    const g = narrow ? 4.6 : 7, colW = narrow ? w : Math.floor((w - 40) / 3), cols = Math.max(6, Math.floor((colW - 4) / g));
    const views = ALGOS.map(cmpView), heights = views.map((v) => v ? Math.ceil(Math.max(S.budget / K, v.used / K) / cols) * g + 70 : 40);
    const total = narrow ? heights.reduce((a, b) => a + b, 0) : Math.max(...heights);
    const d = Math.min(2, devicePixelRatio || 1); c.width = w * d; c.height = total * d; c.style.height = total + "px";
    const x = c.getContext("2d"); x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = "#161616"; x.fillRect(0, 0, w, total);
    let oy = 0;
    views.forEach((v, i) => {
      const ox = narrow ? 0 : i * (colW + 20); x.textBaseline = "top";
      x.fillStyle = "#e6e6e3"; x.font = "600 12px ui-monospace,monospace"; x.fillText(`${ALGO_LABEL[ALGOS[i]]} · ${v ? fmt(v.used) + " / " + fmt(S.budget) : runState(ALGOS[i]) === "stale" ? "stale, other question" : "not run"}`, ox, oy + 2);
      if (!v) { oy += heights[i]; return; }
      const cap = Math.ceil(S.budget / K); x.strokeStyle = "rgba(242,242,240,.28)"; x.setLineDash([4, 4]); x.strokeRect(ox - 2, oy + 22, cols * g + 4, Math.ceil(cap / cols) * g + 4); x.setLineDash([]);
      let k = 0; const place = (n, col, hollow) => { for (let j = 0; j < n; j++) { const px = ox + (k % cols) * g + g / 2, py = oy + 26 + Math.floor(k / cols) * g + g / 2; k++; x.beginPath(); x.arc(px, py, g * 0.3, 0, 6.2832); if (hollow) { x.strokeStyle = col; x.lineWidth = 1; x.stroke(); } else { x.fillStyle = col; x.fill(); } } };
      v.rows.filter((r) => r.on).forEach((r) => place(Math.ceil(r.cost / K), S.chunkIndex[r.id].color, false));
      const used = k; k = Math.ceil(Math.max(cap, used) / cols) * cols;
      v.rows.filter((r) => !r.on).forEach((r) => place(Math.ceil(r.cost / K), S.chunkIndex[r.id].color, true));
      oy += narrow ? heights[i] : 0;
    });
  }

  /* ---------------- chrome ---------------- */
  function totalForSlider() { const rows = rankingOf(S.algo) || ALGOS.map(rankingOf).find(Boolean); return rows ? totalOf(rows) : Math.max(1, pasteAll()); }
  function renderBudgetBar() {
    const bar = $("budgetbar"); const show = S.ingested && ["ask", "rank", "pack", "compare", "export"].includes(S.step); bar.hidden = !show; if (!show) return;
    const rows = rankingOf(S.algo) || ALGOS.map(rankingOf).find(Boolean), max = Math.max(1, totalForSlider());
    S.budget = Math.min(Math.max(1, S.budget), max);
    const v = cur(), prefix = []; if (rows) { let a = 0; rows.forEach((r, i) => { a += r.cost; prefix.push({ n: i + 1, at: a }); }); }
    const sv = v && v.server;
    const status = !v ? "run a question to verify" : !sv ? "preview" : sv.ok === true ? "server-verified" : sv.ok === false ? `MISMATCH: preview ${fmt(sv.previewUsed)} vs server ${fmt(sv.srv.used)}` : "preview only (" + (sv.why || "unverified") + ")";
    const cls = !sv ? "" : sv.ok === true ? "ok" : sv.ok === false ? "bad" : "dim";
    const range = h("input", { id: "budget", type: "range", min: "1", max: String(max), step: "1", value: String(S.budget), "aria-label": "Token budget", oninput: (e) => setBudget(e.target.value, false), onchange: (e) => setBudget(e.target.value, true) });
    const ticks = h("div", { class: "ticks", "aria-hidden": "true" }, ...prefix.map((p) => h("span", { css: `left:${(p.at / max) * 100}%`, text: `top-${p.n}` })));
    bar.replaceChildren(h("div", { class: "brow" }, h("label", { for: "budget", text: "Token budget" }), range, h("input", { id: "bnum", type: "number", min: "1", max: String(max), value: String(S.budget), "aria-label": "Budget in tokens", onchange: (e) => setBudget(e.target.value, true) })),
      ticks,
      h("div", { class: "bread" }, h("span", { text: v ? `packet ${fmt(v.used)} · unused ${fmt(S.budget - v.used)} · ${v.rows.filter((r) => !r.on).length} skipped${v.ev.length ? ` · must-haves ${v.got}/${v.ev.length}` : ""}` : `slider spans 1 to ${fmt(max)} (all retrieved tokens)` }), h("span", { class: cls, text: status }),
        h("button", { type: "button", onclick: sweep, text: S.sweeping ? "stop" : "replay sweep" })));
  }
  function sweep() {
    if (S.sweeping) { clearInterval(S.sweeping); S.sweeping = null; renderBudgetBar(); return; }
    const rows = rankingOf(S.algo); if (!rows) return; let a = 0; const stops = rows.map((r) => (a += r.cost)); let i = 0; setBudget(stops[0] - 1, true);
    S.sweeping = setInterval(() => { if (i >= stops.length) { clearInterval(S.sweeping); S.sweeping = null; renderBudgetBar(); return; } setBudget(stops[i], true); i++; }, 1700); renderBudgetBar();
  }
  function bigCopy() {
    const v = cur(), chunks = Object.keys(S.chunkIndex).length, tokens = Object.values(S.chunkIndex).reduce((a, c) => a + c.tok, 0);
    if (!S.ingested) return { big: S.docs.length ? String(S.docs.length) : "0", cap: S.docs.length ? "FILES READY TO INGEST" : "FILES LOADED", say: "Load files, then ingest. Every token becomes a dot." };
    switch (S.step) {
      case "load": return { big: fmt(tokens), cap: `TOKENS · ${S.docs.length} FILES · ${S.tenants.length} TENANTS`, say: "Each dot is a token as ctxd counts it. Colour is the source file; crimson means the file's own labels say archived or superseded." };
      case "split": return { big: String(chunks), cap: "CHUNKS · SPLIT BY LINE RANGE", say: "Each file is cut into chunks with a line range and a token cost. The cost, not the file size, is what the packer sees." };
      case "ask": return { big: ALGO_LABEL[S.algo].toUpperCase(), cap: ALGO_SUB[S.algo].toUpperCase(), say: "Choose the algorithm that drives Rank and Pack, set the budget, and run. All three algorithms run so Compare has something to compare." };
      case "rank": return { big: v ? String(v.rows.length) : "–", cap: `CANDIDATES · ${S.algo.toUpperCase()} · RANK ORDER`, say: v ? "Chunks line up by the selected algorithm's score. Hover a dot for its token and rank; click to read its chunk." : "Run the question in Ask." };
      case "pack": return { big: v ? `${fmt(v.used)} / ${fmt(S.budget)}` : "–", cap: "ESTIMATED TOKENS PACKED", say: v ? `Whole chunks fill the packet in rank order; one that does not fit is skipped and the next is tried.${v.ev.length ? ` ${v.got} of ${v.ev.length} must-have lines are in.` : ""}${v.stale ? " A chunk from an archived source is packed; ctxd warns, it does not remove it." : ""}` : "Run the question in Ask." };
      case "compare": return { big: String(ALGOS.filter((a) => runState(a) === "fresh").length), cap: `COMPARABLE RUNS · SAME BUDGET ${fmt(S.budget)}`, say: "The same question and budget under each algorithm. Differences in the packed set are the engineering outcome." };
      case "isolate": return { big: S.iso ? String(S.iso.packet.selected.filter((i) => S.chunkIndex[i] && S.chunkIndex[i].tenant !== S.iso.asked).length) : String(S.tenants.length), cap: S.iso ? "CHUNKS RETURNED FROM THE OTHER TENANT" : "TENANTS", say: "Data separation in retrieval, checked by chunk ID." };
      default: return { big: "↓", cap: "EXPORT", say: "The run as JSON or Markdown." };
    }
  }
  const SUB = {
    load: () => `${S.docs.length} file${S.docs.length === 1 ? "" : "s"} · ${S.tenants.length} tenants`,
    split: () => S.ingested ? `${Object.keys(S.chunkIndex).length} chunks` : "not ingested",
    ask: () => `${ALGO_LABEL[S.algo]} · ${S.budget}`,
    rank: () => rankingOf(S.algo) ? `${rankingOf(S.algo).length} ranked` : "not run",
    pack: () => { const v = cur(); return v ? `${fmt(v.used)}/${fmt(S.budget)} tok` : "not run"; },
    compare: () => { const n = ALGOS.filter((a) => runState(a) === "fresh").length, o = ALGOS.filter((a) => runState(a) === "stale").length; return n || o ? `${n} comparable${o ? ` · ${o} stale` : ""}` : "not run"; },
    isolate: () => S.iso ? "checked" : "not run",
    export: () => "json · md",
  };
  function renderNav() {
    $("nav").replaceChildren(...STEPS.map((s, i) => h("li", { role: "option", id: "opt-" + s, "aria-selected": String(S.step === s), tabindex: S.step === s ? "0" : "-1", "data-step": s, onclick: () => go(s) },
      h("span", { class: "n", text: String(i + 1).padStart(2, "0") }), STEP_NAME[s], h("small", { text: SUB[s]() }))));
  }
  function renderAlgo() {
    $("algos").replaceChildren(...ALGOS.map((a) => h("button", { type: "button", "aria-pressed": String(S.algo === a), title: ALGO_SUB[a], onclick: () => { S.algo = a; layoutAll(); retarget(false); render(); }, text: `${ALGO_LABEL[a]}${a !== "lexical" && S.embeddingVersion && /^fake/u.test(S.embeddingVersion) ? " (test double)" : ""}` })));
    const key = S.step === "pack" ? "pack" : S.algo; window.Space.show(key, S.step === "pack" ? "budget packer" : (window.CTXD_FORMULAS[S.algo].tag));
  }
  function renderStep() {
    const c = bigCopy(); $("big").textContent = c.big; $("capline").textContent = c.cap; $("say").textContent = c.say;
    $("panel").replaceChildren(...PANELS[S.step]());
    $("err").textContent = S.error; $("err").hidden = !S.error;
    $("busy").textContent = S.busy; $("busy").hidden = !S.busy;
    $("stat").textContent = `${STEP_NAME[S.step]}${S.ingested ? " · " + S.algo + " · " + S.budget : ""}`;
    $("src").textContent = S.source === "recorded" ? `recorded ${REC.recorded_at.slice(0, 10)}` : `live ${S.api}`;
    $("ver").textContent = `ctxd ${S.version || REC.ctxd_version}`;
    $("note").hidden = !(S.embeddingVersion && /^fake/u.test(S.embeddingVersion));
    renderPin(); if (S.step === "compare") requestAnimationFrame(drawCompare);
  }
  function render() { renderNav(); renderAlgo(); renderBudgetBar(); renderStep(); if (window.Arch && !S.touring) window.Arch.focus(S.step, S.algo); }
  function go(s) { S.step = s; if (S.sweeping && s !== "pack") { clearInterval(S.sweeping); S.sweeping = null; } history.replaceState(null, "", `#/${s}`); layoutAll(); retarget(false); render(); const o = $("opt-" + s); if (o && document.activeElement && document.activeElement.closest && document.activeElement.closest("#nav")) o.focus(); }

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return; const t = e.target; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) { if (!(t.type === "range")) return; }
    const i = STEPS.indexOf(S.step);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (t.closest && t.closest("table,details,.panel button")) return; e.preventDefault(); const n = e.key === "ArrowDown" ? (i + 1) % STEPS.length : (i - 1 + STEPS.length) % STEPS.length; go(STEPS[n]); $("opt-" + STEPS[n]).focus(); }
    else if (e.key >= "1" && e.key <= "8") { go(STEPS[Number(e.key) - 1]); }
    else if (e.key === "Escape") { S.pin = null; renderPin(); }
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !$("budgetbar").hidden && !(t && t.type === "range")) { e.preventDefault(); setBudget(S.budget + (e.key === "ArrowRight" ? 1 : -1) * Math.max(1, Math.round(totalForSlider() / 100)), true); }
  });
  window.addEventListener("hashchange", () => { const m = location.hash.match(/^#\/(\w+)/); if (m && STEPS.includes(m[1]) && m[1] !== S.step) go(m[1]); });
  function resize() {
    W = Math.max(300, Math.floor($("stage").getBoundingClientRect().width)); G = W >= 900 ? 9 : W >= 640 ? 7.5 : W >= 480 ? 6 : 4.6; M = W < 500 ? 10 : 20; DPR = Math.min(2, devicePixelRatio || 1);
    layoutAll(); retarget(true); if (S.step === "compare") drawCompare();
  }
  let rz; new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => { const w = Math.floor($("stage").getBoundingClientRect().width); if (w !== W) resize(); }, 120); }).observe($("stage"));

  /* ---------------- boot ---------------- */
  window.Space.mount({ canvas: $("space"), label: $("splabel"), formula: $("spformula"), sub: $("spsub"), tex: $("sptex"), name: "" });
  window.Arch.mount($("archsvg"), $("archsay"));
  $("archtour").addEventListener("click", () => {
    const b = $("archtour");
    if (S.touring) { window.Arch.stopTour(); S.touring = false; b.textContent = "Trace the path"; b.setAttribute("aria-pressed", "false"); window.Arch.focus(S.step, S.algo); return; }
    S.touring = true; b.textContent = "Stop"; b.setAttribute("aria-pressed", "true");
    window.Arch.tour(S.algo, (st) => { if (st === null) { S.touring = false; b.textContent = "Trace the path"; b.setAttribute("aria-pressed", "false"); window.Arch.focus(S.step, S.algo); } });
  });
  $("textoggle").addEventListener("click", () => { const p = $("texpanel"); p.hidden = !p.hidden; $("textoggle").setAttribute("aria-expanded", String(!p.hidden)); });
  const m0 = location.hash.match(/^#\/(\w+)/); if (m0 && STEPS.includes(m0[1])) S.step = m0[1];
  window.ConsoleDebug = { S, run, runOne, ingest, loadSample, view, go, runState };
  resize(); render(); requestAnimationFrame(frame);
  if (S.source === "recorded") loadSample().then(async () => {
    const want = m0 && STEPS.includes(m0[1]) ? m0[1] : "pack";
    await ingest(); await run(); S.step = want; sync();
  });
})();
