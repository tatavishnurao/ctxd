"use strict";
(() => {
  const { SOURCE_METADATA_KEYS, parseMetadata } = AuditParser;
  const core = AuditCore;
  const byId = (id) => document.getElementById(id);
  const TENANT = /^[A-Za-z0-9._-]{1,100}$/;
  const REFERENCE_BUDGET = 1_000_000_000;
  const WARNINGS = {
    top_candidate_dropped: "The best-ranked chunk did not fit",
    higher_ranked_skipped: "A lower-ranked chunk got in ahead of a better-ranked one",
    superseded_source_selected: "The packet includes a source labelled stale",
  };

  const state = {
    tenants: [], documents: [], manifest: null, tickets: new Map(), sample: false,
    ingested: false, run: null, isolation: null, version: null, generation: 0, corpus: 0, nextId: 0,
  };

  function el(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (key === "text") element.textContent = value;
      else if (key === "class") element.className = value;
      else element.setAttribute(key, value);
    }
    element.append(...children);
    return element;
  }
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const mono = (text) => el("span", { class: "mono", text: String(text) });
  const place = (meta) => `${meta.source_path}:${meta.start_line}-${meta.end_line}`;
  const announce = (message) => { byId("live").textContent = message; };
  const tenant = () => byId("tenant").value;

  function lock(...numbers) {
    for (const number of numbers) byId(`s${number}`).classList.add("locked");
  }
  function unlock(...numbers) {
    for (const number of numbers) byId(`s${number}`).classList.remove("locked");
  }
  function dropRun() {
    state.generation += 1;
    state.run = null;
    state.isolation = null;
    for (const id of ["ranked", "packing", "received", "ledger", "isolation"]) byId(id).replaceChildren();
    lock(4, 5, 6, 7, 8, 9);
  }
  function dropIngest() {
    dropRun();
    state.corpus += 1;
    state.ingested = false;
    for (const doc of state.documents) doc.result = null;
    byId("strips").replaceChildren();
    lock(2, 3);
  }

  // ---------- errors and API ----------

  function showError(title, ...detail) {
    const box = byId("error");
    box.replaceChildren(el("strong", { text: title }), ...detail);
    const close = el("button", { type: "button", text: "Dismiss" });
    close.addEventListener("click", clearError);
    box.append(el("div", { class: "actions" }, close));
    box.hidden = false;
    box.focus();
  }
  function clearError() {
    byId("error").hidden = true;
    byId("error").replaceChildren();
  }

  class ApiError extends Error {
    constructor(message, url, status, detail) {
      super(message);
      Object.assign(this, { url, status, detail });
    }
  }

  function apiOrigin() {
    let url;
    try { url = new URL(byId("api").value.trim()); } catch { url = null; }
    if (!url || url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) {
      throw new Error("The API origin must be http://127.0.0.1:<port> or http://localhost:<port>.");
    }
    return url.origin;
  }

  async function api(route, { tenantId, body } = {}) {
    const url = apiOrigin() + route;
    let response;
    try {
      response = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: body ? { "content-type": "application/json", "x-tenant-id": tenantId } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ApiError("The API is unreachable.", url);
    }
    let payload = null;
    try { payload = await response.json(); } catch { /* reported below */ }
    if (!response.ok || payload === null) {
      const detail = payload?.detail === undefined ? "no JSON body" : JSON.stringify(payload.detail);
      throw new ApiError(`HTTP ${response.status}: ${detail}`, url, response.status, detail);
    }
    return payload;
  }

  function startCommand() {
    const origin = location.origin;
    const port = (() => { try { return new URL(apiOrigin()).port || "80"; } catch { return "8000"; } })();
    return "CTXD_STORAGE_BACKEND=memory CTXD_ENVIRONMENT=development CTXD_AUTH_MODE=none \\\n" +
      `  CTXD_OTEL_ENABLED=false CTXD_CORS_ALLOW_ORIGINS='["${origin}"]' \\\n` +
      `  uv run uvicorn ctxd.app.main:app --host 127.0.0.1 --port ${port}`;
  }

  function report(error) {
    if (error instanceof ApiError && error.status === undefined) {
      showError("The API is unreachable.",
        el("p", {}, "Tried ", mono(error.url), ". Start it from the repository root, allowing this page's origin:"),
        el("pre", { text: startCommand() }));
    } else if (error instanceof ApiError) {
      showError("The API refused the request.", el("p", {}, mono(error.url)), el("p", { text: error.message }));
    } else {
      showError("That did not work.", el("p", { text: error.message }));
    }
  }

  async function guard(button, label, work) {
    const original = button.textContent;
    clearError();
    button.disabled = true;
    button.textContent = label;
    try { await work(); } catch (error) { report(error); } finally {
      button.textContent = original;
      button.disabled = false;
      byId("ingest").disabled = !state.documents.length;
    }
  }

  // ---------- 1. documents ----------

  function addTenant(name) {
    if (!TENANT.test(name)) throw new Error("A tenant ID uses letters, digits, dot, dash or underscore (up to 100).");
    if (!state.tenants.includes(name)) {
      if (!state.tenants.length) byId("tenant").replaceChildren();
      state.tenants.push(name);
      byId("tenant").append(el("option", { value: name, text: name }));
    }
    byId("tenant").value = name;
    refreshOthers();
  }

  function refreshOthers() {
    const current = byId("other").value;
    const others = state.tenants.filter((name) => name !== tenant());
    byId("other").replaceChildren(...others.map((name) => el("option", { value: name, text: name })));
    if (others.includes(current)) byId("other").value = current;
  }

  function addDocument(tenantId, name, content) {
    if (!/\.(md|txt)$/i.test(name)) throw new Error(`${name}: only .md and .txt files are accepted.`);
    if (!content.trim()) throw new Error(`${name}: the document is empty.`);
    if (state.documents.some((doc) => doc.tenant === tenantId && doc.name === name)) {
      throw new Error(`${name}: ${tenantId} already has a document with this name. Remove it first.`);
    }
    const parsed = parseMetadata(name, content);
    state.documents.push({ id: ++state.nextId, tenant: tenantId, name, content, parsed,
      metadata: { ...parsed.metadata }, synthetic: false, result: null });
  }

  /* The rules that apply to what will be sent: an edited value quotes the operator, not the file. */
  function rulesFor(doc) {
    return SOURCE_METADATA_KEYS.filter((key) => doc.metadata[key]).map((key) => {
      const read = doc.parsed.rules.find((rule) => rule.key === key);
      if (read && read.value === doc.metadata[key]) return read;
      return { key, value: doc.metadata[key], source: "edited", line: null,
        quote: `${key}: ${doc.metadata[key]} (entered in this page; the file ${read ? `said "${read.quote}"` : "did not say"})` };
    });
  }

  function ruleText(rule) {
    if (rule.source === "front_matter") return `front matter, line ${rule.line}`;
    return rule.source === "filename" ? "filename token" : "operator edit";
  }

  function metadataView(doc) {
    const box = el("div");
    const rules = rulesFor(doc);
    const chips = el("div", { class: "chips" },
      ...rules.map((rule) => el("span", { class: "chip", text: `${rule.key}: ${rule.value}` })));
    if (!rules.length) chips.append(el("span", { class: "chip", text: "no source metadata" }));
    box.append(chips);
    for (const rule of rules.filter((item) => item.key === "status" || item.key === "superseded_by" || item.source !== "front_matter")) {
      box.append(el("p", { class: "rule", text: `${rule.key} set by ${ruleText(rule)}:` }), el("blockquote", { text: rule.quote }));
    }
    for (const note of doc.parsed.notes) box.append(el("p", { class: "rule", text: note }));
    if (core.claimsSuperseded(doc.metadata)) {
      box.append(el("p", { class: "rule", text: "Labelled stale: reported from source metadata, not verified." }));
    }
    return box;
  }

  function renderDocuments() {
    const list = byId("documents");
    list.replaceChildren(...state.documents.map((doc) => {
      let view = metadataView(doc);
      const fields = el("div", { class: "fields" });
      for (const key of SOURCE_METADATA_KEYS) {
        const input = el("input", { id: `m${doc.id}-${key}`, value: doc.metadata[key] ?? "", spellcheck: "false" });
        input.addEventListener("input", () => {
          if (input.value.trim()) doc.metadata[key] = input.value.trim();
          else delete doc.metadata[key];
          const next = metadataView(doc);
          view.replaceWith(next);
          view = next;
          dropIngest();
        });
        fields.append(el("div", {}, el("label", { for: input.id, text: key }), input));
      }
      const remove = el("button", { type: "button", text: "Remove", "aria-label": `Remove ${doc.name} from ${doc.tenant}` });
      remove.addEventListener("click", () => {
        state.documents = state.documents.filter((other) => other !== doc);
        state.sample = false;
        dropIngest();
        renderDocuments();
        byId("sample").focus();
      });
      return el("li", {},
        el("div", { class: "doc-head" }, el("strong", { text: doc.name }),
          el("span", { class: "note", text: `tenant ${doc.tenant} · ${core.countTokens(doc.content)} est. tokens` })),
        view,
        el("details", {}, el("summary", { text: "Edit metadata before ingest" }), fields, el("div", { class: "actions" }, remove)));
    }));
    byId("ingest").disabled = !state.documents.length;
    const label = byId("corpus-label");
    label.hidden = !state.documents.some((doc) => doc.synthetic);
    label.textContent = state.sample ? "synthetic sample corpus" : "contains synthetic sample documents";
  }

  async function addFiles(files) {
    const owner = tenant();
    if (!owner) throw new Error("Add a tenant first, then add its documents.");
    const problems = [];
    for (const file of files) {
      try {
        const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        addDocument(owner, file.name, content);
        state.sample = false;
      } catch (error) {
        problems.push(error instanceof TypeError ? `${file.name}: not valid UTF-8 text.` : error.message);
      }
    }
    dropIngest();
    renderDocuments();
    if (problems.length) throw new Error(problems.join(" "));
  }

  async function sampleFile(path) {
    const response = await fetch(`sample/${path}`);
    if (!response.ok) throw new Error(`Could not read sample/${path}. Serve tools/audit over HTTP.`);
    return new TextDecoder().decode(await response.arrayBuffer());
  }

  async function loadSample() {
    const manifest = JSON.parse(await sampleFile("manifest.json"));
    const contents = await Promise.all(manifest.documents.map((doc) => sampleFile(doc.file)));
    const tickets = await Promise.all(manifest.tasks.map((task) => sampleFile(`tickets/${task.task_id}.md`)));
    state.documents = [];
    state.tenants = [];
    manifest.documents.forEach((doc, index) => {
      if (!state.tenants.includes(doc.tenant_id)) addTenant(doc.tenant_id);
      addDocument(doc.tenant_id, doc.source_path, contents[index]);
      state.documents[index].synthetic = true;
    });
    state.manifest = manifest;
    state.tickets = new Map(manifest.tasks.map((task, index) => [task.tenant_id, tickets[index].trim()]));
    state.sample = true;
    byId("tenant").value = manifest.tasks[0].tenant_id;
    refreshOthers();
    byId("question").value = state.tickets.get(tenant());
    dropIngest();
    renderDocuments();
    announce(`Loaded ${state.documents.length} synthetic documents for ${state.tenants.length} tenants.`);
  }

  // ---------- 2. ingest ----------

  async function ingest() {
    dropIngest();
    const corpus = state.corpus;
    state.version = (await api("/openapi.json")).info.version;
    for (const doc of state.documents) {
      const result = await api("/v1/documents", { tenantId: doc.tenant, body: {
        tenant_id: doc.tenant, source_path: doc.name,
        source_type: /\.md$/i.test(doc.name) ? "markdown" : "text",
        content: doc.content, metadata: doc.metadata,
      } });
      if (corpus !== state.corpus) return;
      doc.result = result;
    }
    state.ingested = true;
    renderStrips();
    unlock(2, 3);
    renderFits();
    announce("Ingest complete. The question stage is unlocked.");
    byId("s2").scrollIntoView();
  }

  function heldOver(doc) {
    return SOURCE_METADATA_KEYS.filter((key) => doc.result.document.metadata[key] !== undefined &&
      String(doc.result.document.metadata[key]) !== (doc.metadata[key] ?? ""));
  }

  function renderStrips() {
    byId("strips").replaceChildren(...state.documents.map((doc) => {
      const chunks = doc.result.chunks;
      const strip = el("div", { class: "chunks" }, ...chunks.map((chunk, index) => {
        const piece = el("div", { class: "piece" },
          el("span", { text: `lines ${chunk.start_line}-${chunk.end_line}` }),
          el("span", { text: `${chunk.token_count} tok · ${core.shortHash(chunk.content_hash)}` }));
        piece.style.setProperty("--weight", chunk.token_count);
        piece.style.setProperty("--delay", `${index * 90}ms`);
        piece.style.setProperty("--shift", `${index * 1.5}rem`);
        return piece;
      }));
      const box = el("div", { class: "strip" },
        el("div", { class: "doc-head" }, el("strong", { text: doc.name }),
          el("span", { class: "note", text: `${doc.tenant} · ${plural(chunks.length, "chunk")} · ${doc.result.created ? "stored" : "already stored"}` })),
        strip);
      const kept = heldOver(doc);
      if (kept.length) {
        box.append(el("p", { class: "rule", text: `The server still holds an earlier value for ${kept.join(", ")}. ctxd merges metadata on unchanged content; restart the in-memory API to clear it.` }));
      }
      return box;
    }));
  }

  // ---------- 3. question ----------

  const tenantDocuments = (name) => state.documents.filter((doc) => doc.tenant === name && doc.result);
  const tenantChunks = (name) => tenantDocuments(name).flatMap((doc) => doc.result.chunks);

  function renderFits() {
    if (!state.ingested) return;
    const sizes = tenantChunks(tenant()).map((chunk) => chunk.token_count).sort((a, b) => a - b);
    if (!sizes.length) {
      byId("fits").textContent = `${tenant()} has no ingested documents.`;
      return;
    }
    const budget = Number(byId("budget").value);
    let used = 0;
    let fit = 0;
    for (const size of sizes) if (used + size <= budget) { used += size; fit += 1; }
    byId("fits").textContent = `What fits: ${tenant()} holds ${sizes.length} chunks, ` +
      `${sizes[0]} to ${sizes[sizes.length - 1]} est. tokens each. A budget of ${budget} could hold at most ` +
      `${fit} of them (smallest first). Which ones it holds depends on rank.`;
  }

  function positive(id, max) {
    const value = Number(byId(id).value);
    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
      throw new Error(`${byId(id).labels[0].textContent}: enter a whole number from 1 to ${max}.`);
    }
    return value;
  }

  async function query(tenantId, inputs, budget) {
    const response = await api("/v1/query", { tenantId, body: {
      tenant_id: tenantId, query: inputs.question, top_k: inputs.topK,
      max_context_tokens: budget, retrieval_mode: "lexical",
    } });
    const packet = response.context;
    if (!packet || !Array.isArray(packet.candidates) || !Array.isArray(packet.metadata?.omitted_candidates)) {
      throw new Error("The response lacks the packet fields this page reads. Is the API older than this page?");
    }
    return packet;
  }

  async function runQuestion() {
    dropRun();
    const generation = state.generation;
    const inputs = { tenant: tenant(), question: byId("question").value.trim(),
      budget: positive("budget", REFERENCE_BUDGET), topK: positive("topk", 100) };
    if (!inputs.question) throw new Error("Paste the ticket text first.");
    if (!tenantDocuments(inputs.tenant).length) throw new Error(`${inputs.tenant} has no ingested documents.`);
    const packet = await query(inputs.tenant, inputs, inputs.budget);
    const reference = await query(inputs.tenant, inputs, REFERENCE_BUDGET);
    if (generation !== state.generation) return;
    const rows = core.rankedList(packet, reference);
    state.run = { inputs, packet, rows, sample: state.sample, at: new Date().toISOString() };
    renderRanked();
    renderPacking();
    renderReceived();
    renderLedger();
    refreshOthers();
    unlock(4, 5, 6, 7, 8, 9);
    byId("isolate").disabled = !byId("other").value;
    announce(`${rows.length} candidates retrieved, ${packet.candidates.length} packed.`);
    byId("s4").scrollIntoView();
  }

  // ---------- 4 to 6 ----------

  const documentFor = (meta, owner) => tenantDocuments(owner).find((doc) => doc.result.document.document_id === meta.document_id);
  const chunkFor = (candidate, owner) => tenantChunks(owner).find((chunk) => chunk.chunk_id === candidate.source_id);

  function firstLine(content) {
    const lines = content.split("\n").map((line) => line.trim()).filter(Boolean);
    return lines.find((line) => !/^(---|#|[a-z_]+:)/.test(line)) ?? lines[0] ?? "";
  }

  /* Quote the document's own label for a stale claim. */
  function staleQuotes(candidate, owner) {
    const claims = candidate.metadata.source_metadata ?? {};
    if (!core.claimsSuperseded(claims)) return [];
    const doc = documentFor(candidate.metadata, owner);
    const keys = ["status", "superseded_by"].filter((key) =>
      claims[key] && core.claimsSuperseded({ [key]: claims[key] }));
    return keys.map((key) => {
      const rule = doc && rulesFor(doc).find((item) => item.key === key && item.value === String(claims[key]));
      return rule ? { quote: rule.quote, how: ruleText(rule) }
        : { quote: `${key}: ${claims[key]}`, how: "server metadata; not from a file read in this session" };
    });
  }

  function renderRanked() {
    const { rows, inputs } = state.run;
    if (!rows.length) {
      byId("ranked").replaceChildren(el("p", { text: "Nothing matched this question for this tenant. The packet is empty." }));
      return;
    }
    const foreign = rows.filter((row) => !chunkFor(row.candidate, inputs.tenant)).length;
    byId("ranked").replaceChildren(
      el("p", { class: "note", text: `All ${rows.length} retrieved chunks in lexical (BM25) rank order, up to ${inputs.topK}. Costs are estimated tokens.` }),
      ...(foreign ? [el("p", { text: `${foreign} of these chunks were not ingested in this session. The API already held data for this tenant; restart it for a clean audit.` })] : []),
      el("ol", {}, ...rows.map((row) => {
        const meta = row.candidate.metadata;
        const stale = core.claimsSuperseded(meta.source_metadata);
        return el("li", { class: "rank-row" }, el("span", { class: "num", text: row.rank }),
          el("div", {},
            el("div", { class: "line" }, el("span", { class: "path", text: place(meta) }),
              el("span", { class: "num", text: `${row.candidate.token_cost} tok · score ${row.candidate.relevance_score.toFixed(2)}` })),
            el("p", { class: "preview", text: firstLine(row.candidate.content) }),
            el("p", { class: "rule", text: `${row.selected ? "In the packet" : "Omitted"}${stale ? " · labelled stale (reported from source metadata, not verified)" : ""}` })));
      })));
  }

  function warningEvidence(code) {
    const { rows, inputs } = state.run;
    const omitted = rows.filter((row) => !row.selected);
    const lastPacked = Math.max(0, ...rows.filter((row) => row.selected).map((row) => row.rank));
    let hits = [];
    if (code === "top_candidate_dropped") hits = omitted.filter((row) => row.rank === 1);
    if (code === "higher_ranked_skipped") hits = omitted.filter((row) => row.rank < lastPacked);
    if (code === "superseded_source_selected") {
      hits = rows.filter((row) => row.selected && core.claimsSuperseded(row.candidate.metadata.source_metadata));
    }
    return hits.map((row) => ({ row,
      quotes: code === "superseded_source_selected" ? staleQuotes(row.candidate, inputs.tenant)
        : [{ quote: firstLine(row.candidate.content), how: `rank ${row.rank}, ${core.skipReason(row)}` }] }));
  }

  function warningCard(code) {
    const stale = code === "superseded_source_selected";
    const card = el("div", { class: stale ? "card stale" : "card" },
      el("h3", { text: WARNINGS[code] ?? "Server warning" }), el("p", {}, mono(code)));
    if (stale) card.append(el("p", { text: "Supersession is reported from source metadata, not verified." }));
    for (const { row, quotes } of warningEvidence(code)) {
      for (const { quote, how } of quotes) {
        card.append(el("blockquote", { text: quote }), el("p", { class: "rule", text: how }));
      }
      card.append(el("p", {}, el("a", { href: `#chunk-${row.rank}`, text: `Read ${place(row.candidate.metadata)}` })));
    }
    return card;
  }

  function renderPacking() {
    const { packet, rows } = state.run;
    const chosen = rows.filter((row) => row.selected);
    const omitted = rows.filter((row) => !row.selected);
    const bar = el("div", { class: "bar", role: "img",
      "aria-label": `${packet.context_tokens} of ${packet.token_budget} estimated tokens used` },
      ...chosen.map((row, index) => {
        const part = el("div", { class: "fill", title: `rank ${row.rank}: ${row.candidate.token_cost} tokens` });
        part.style.setProperty("--share", `${(row.candidate.token_cost / packet.token_budget) * 100}%`);
        part.style.setProperty("--delay", `${index * 180}ms`);
        return part;
      }));
    const block = (row, kind) => el("li", {}, el("a", { class: `block ${kind}`, href: `#chunk-${row.rank}` },
      el("span", { class: "mono", text: `#${row.rank} ${place(row.candidate.metadata)}` }),
      el("span", { class: "mono", text: row.selected ? `${row.candidate.token_cost} tok · ${row.left} left after` : core.skipReason(row) })));
    const column = (title, items, empty) => el("div", {}, el("h3", { text: title }),
      items.length ? el("ol", {}, ...items) : el("p", { class: "note", text: empty }));
    byId("packing").replaceChildren(
      el("p", {}, mono(`${packet.context_tokens} / ${packet.token_budget}`), " estimated tokens · ",
        mono(`${packet.metadata.selected_candidate_count} of ${packet.metadata.retrieved_candidate_count}`), " chunks packed · ",
        mono(packet.metadata.dropped_due_to_budget), " dropped for budget"),
      bar,
      el("p", { class: "note", text: "Chunks are packed whole, in rank order. One that does not fit is skipped and the next is tried." }),
      el("div", { class: "columns" },
        column("In the packet", chosen.map((row) => block(row, "solid")), "Nothing fit this budget."),
        column("Omitted", omitted.map((row, index) => block(row, index ? "ghost" : "ghost key-omission")), "Nothing was omitted.")),
      ...(packet.metadata.warnings ?? []).map(warningCard),
      ...(packet.metadata.warnings?.length ? [] : [el("p", { text: "The server returned no warnings for this packet. That is not a statement that the packet is sufficient." })]));
  }

  function chunkView(row, owner) {
    const meta = row.candidate.metadata;
    const chunk = chunkFor(row.candidate, owner);
    return el("div", { class: "chunk-text", id: `chunk-${row.rank}`, tabindex: "-1" },
      el("pre", { text: row.candidate.content }),
      el("p", { class: "provenance", text: `${place(meta)} · chunk ${core.shortHash(chunk?.content_hash)} · document ${core.shortHash(meta.document_content_hash)}` }));
  }

  function renderReceived() {
    const { packet, rows, inputs } = state.run;
    const chosen = rows.filter((row) => row.selected);
    const omitted = rows.filter((row) => !row.selected);
    byId("received").replaceChildren(
      el("p", { class: "note", text: "Each block is a candidate's content exactly as /v1/query returned it, in packet order. The provenance line under it is this page's rendering; how an integrator joins blocks into a prompt is up to them." }),
      el("p", {}, "Packet ", mono(packet.packet_id)),
      ...(chosen.length ? chosen.map((row) => chunkView(row, inputs.tenant)) : [el("p", { text: "The agent receives no evidence." })]),
      ...(omitted.length ? [el("details", { id: "not-received" },
        el("summary", { text: `Not received: text of the ${omitted.length} omitted chunks` }),
        ...omitted.map((row) => chunkView(row, inputs.tenant)))] : []));
  }

  function revealTarget() {
    const target = location.hash.startsWith("#chunk-") && byId(location.hash.slice(1));
    if (!target) return;
    const details = target.closest("details");
    if (details) details.open = true;
    target.scrollIntoView();
    target.focus({ preventScroll: true });
  }

  // ---------- 7. ledger ----------

  function ledgerData() {
    const { inputs, packet, rows } = state.run;
    const docs = tenantDocuments(inputs.tenant);
    const k = Number(byId("naive-k").value);
    return { paste_everything_tokens: docs.reduce((total, doc) => total + core.countTokens(doc.result.document.content), 0),
      documents: docs.length, packet_tokens: packet.context_tokens, packet_chunks: packet.candidates.length,
      naive: core.naiveTopK(rows, Number.isSafeInteger(k) && k > 0 ? k : 1, packet.token_budget) };
  }

  function exampleOracle() {
    const { inputs, packet, rows, sample } = state.run;
    const task = state.manifest?.tasks.find((item) => item.tenant_id === inputs.tenant && item.required.length);
    if (!sample || !task || core.normalize(task.question) !== core.normalize(inputs.question)) return null;
    try {
      const best = core.oracle(state.manifest, task, rows.map((row) => row.candidate));
      const covered = core.coveredItems(state.manifest, task, packet.candidates);
      const labels = (ids) => task.required.filter((item) => ids.includes(item.item_id)).map((item) => item.label);
      return { tokens: best?.tokens ?? null, covered: covered.length, required: task.required.length,
        missing: labels(task.required.map((item) => item.item_id).filter((id) => !covered.includes(id))),
        ranks: best ? rows.filter((row) => best.ids.includes(row.candidate.source_id)).map((row) => row.rank) : [] };
    } catch { return null; }
  }

  function renderLedger() {
    if (!state.run) return;
    const data = ledgerData();
    const { packet } = state.run;
    const rows = [
      [`Paste everything: all ${data.documents} documents of this tenant`, data.paste_everything_tokens],
      [`Naive: top ${data.naive.k} chunks by count${data.naive.overBudget ? `, ${data.naive.overBudget} over the budget` : ", within the budget"}`, data.naive.tokens],
      [`ctxd: ${data.packet_chunks} whole chunks within a budget of ${packet.token_budget}`, data.packet_tokens],
    ];
    const parts = [
      el("table", {}, el("thead", {}, el("tr", {}, el("th", { scope: "col", text: "What the agent would be sent" }), el("th", { scope: "col", text: "Est. tokens" }))),
        el("tbody", {}, ...rows.map(([label, value]) => el("tr", {}, el("th", { scope: "row", text: label }), el("td", { text: value }))))),
      el("p", { class: "note", text: "Paste-everything counts each ingested document once with the same word-and-punctuation approximation ctxd uses. The naive figure sums the first k ranked chunks. Fewer tokens is not better answers: quality impact is not measured." }),
    ];
    const example = exampleOracle();
    if (example) {
      parts.push(el("h3", { text: "Bundled sample only: example, one fixture" }),
        el("p", { text: `This synthetic ticket has hand-labelled expected evidence. The packet contains ${example.covered} of ${example.required} labelled items.` }),
        el("p", { text: example.tokens === null ? "The retrieved chunks cannot cover every labelled item."
          : `The cheapest set of retrieved chunks that contains all of them costs ${example.tokens} est. tokens (ranks ${example.ranks.join(", ")}), found by trying every subset on this page. It needs the labels, so ctxd cannot do this, and no such figure exists for your documents.` }),
        ...(example.missing.length ? [el("p", { text: `Missing from the packet: ${example.missing.join("; ")}.` })] : []),
        el("p", { class: "note", text: "Not a benchmark." }));
    }
    byId("ledger").replaceChildren(...parts);
  }

  // ---------- 8. tenant data separation ----------

  async function isolate() {
    const run = state.run;
    const other = byId("other").value;
    state.isolation = null;
    byId("isolation").replaceChildren();
    const packet = await query(other, run.inputs, REFERENCE_BUDGET);
    if (run !== state.run) return;
    const ids = (name) => new Set(tenantChunks(name).map((chunk) => chunk.chunk_id));
    const check = core.isolationCheck(packet.candidates, ids(other), ids(run.inputs.tenant));
    state.isolation = { tenant: other, returned: check.returned, cross_tenant: check.crossTenant,
      unknown: check.unknown, mismatch: null,
      sources: packet.candidates.map((candidate) => place(candidate.metadata)) };
    const clean = !check.crossTenant.length && !check.unknown.length;
    byId("isolation").replaceChildren(
      el("h3", { text: check.crossTenant.length ? `Separation failed: ${plural(check.crossTenant.length, "chunk")} from ${run.inputs.tenant}`
        : `${check.crossTenant.length} chunks from ${run.inputs.tenant} returned to ${other}` }),
      el("p", { text: `${plural(check.returned, "chunk")} came back for ${other}; ${check.returned - check.crossTenant.length - check.unknown.length} of ${check.returned} matched by ID what ${other} ingested here.` }),
      ...(check.unknown.length ? [el("p", { text: `${check.unknown.length} were not ingested in this session, so this page cannot attribute them. Restart the API and repeat.` })] : []),
      ...(!check.returned ? [el("p", { text: "Nothing matched for the other tenant, so this run is weak evidence of separation." })] : []),
      el("ul", {}, ...state.isolation.sources.map((source) => el("li", {}, mono(`${other} · ${source}`)))),
      mismatchProbe(),
      el("p", { class: "note", text: "This shows storage scoping and the header/body check on a development instance. Development mode trusts the header; it is not a test of authentication." }));
    announce(clean ? "Separation run complete: no cross-tenant chunks." : "Separation run complete: review the result.");
  }

  /* Opt-in: the browser logs the expected refusal as a failed request. */
  function mismatchProbe() {
    const run = state.run;
    const result = state.isolation;
    const out = el("div");
    const button = el("button", { type: "button", id: "mismatch", text: "Send a mismatched request" });
    button.addEventListener("click", () => guard(button, "Sending…", async () => {
      let mismatch;
      try {
        await api("/v1/query", { tenantId: result.tenant,
          body: { tenant_id: run.inputs.tenant, query: run.inputs.question } });
        mismatch = { status: 200, detail: "ACCEPTED. A mismatched request was not refused." };
      } catch (error) {
        if (!(error instanceof ApiError) || error.status === undefined) throw error;
        mismatch = { status: error.status, detail: error.detail };
      }
      result.mismatch = mismatch;
      out.replaceChildren(
        el("p", { text: `Header x-tenant-id ${result.tenant}, body tenant_id ${run.inputs.tenant}. The server answered:` }),
        el("pre", { text: `HTTP ${mismatch.status}\n${mismatch.detail}` }));
    }));
    return el("div", {}, el("h3", { text: "A mismatched request" }),
      el("p", { text: "Name one tenant in the header and the other in the body. A refusal also appears in the browser console as a failed request." }),
      el("div", { class: "actions" }, button), out);
  }

  // ---------- 9. export ----------

  function auditRecord() {
    const { inputs, packet, rows, sample, at } = state.run;
    const withHash = (candidate) => ({ ...candidate, chunk_hash: chunkFor(candidate, inputs.tenant)?.content_hash ?? null });
    const example = exampleOracle();
    return {
      generated_at: new Date().toISOString(), queried_at: at, ctxd_version: state.version, api: apiOrigin(),
      statement: "ctxd selects evidence. It does not write an answer.",
      corpus: sample ? "synthetic sample"
        : state.documents.some((doc) => doc.synthetic) ? "operator-supplied and synthetic sample documents"
          : "operator-supplied documents",
      tenant: inputs.tenant, question: inputs.question, top_k: inputs.topK, retrieval_mode: packet.metadata.requested_mode,
      documents: state.documents.map((doc) => ({ tenant: doc.tenant, source_path: doc.name, metadata: doc.metadata,
        rules: rulesFor(doc), notes: doc.parsed.notes, document_id: doc.result.document.document_id,
        content_hash: doc.result.document.content_hash,
        chunks: doc.result.chunks.map((chunk) => ({ chunk_id: chunk.chunk_id, start_line: chunk.start_line,
          end_line: chunk.end_line, token_count: chunk.token_count, content_hash: chunk.content_hash })) })),
      ranked: rows.map((row) => ({ rank: row.rank, source_id: row.candidate.source_id,
        source_path: row.candidate.metadata.source_path, start_line: row.candidate.metadata.start_line,
        end_line: row.candidate.metadata.end_line, token_cost: row.candidate.token_cost,
        relevance_score: row.candidate.relevance_score, outcome: row.selected ? "in packet" : core.skipReason(row) })),
      packet: { ...packet, candidates: packet.candidates.map(withHash) },
      omitted: rows.filter((row) => !row.selected).map((row) => ({
        ...packet.metadata.omitted_candidates.find((entry) => entry.rank === row.rank), reason: core.skipReason(row) })),
      warnings: (packet.metadata.warnings ?? []).map((code) => ({ code,
        evidence: warningEvidence(code).flatMap(({ row, quotes }) => quotes.map((item) =>
          `${place(row.candidate.metadata)} "${item.quote}" (${item.how})`)) })),
      ledger: ledgerData(),
      isolation: state.isolation,
      example_oracle: example && example.tokens !== null ? example : null,
    };
  }

  function download(name, type, body) {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const link = el("a", { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportAudit(kind) {
    if (!state.run) return;
    try {
      const record = auditRecord();
      const stem = `ctxd-audit-${record.tenant}-${record.generated_at.replace(/[:.]/g, "-")}`;
      if (kind === "json") download(`${stem}.json`, "application/json", `${JSON.stringify(record, null, 2)}\n`);
      else download(`${stem}.md`, "text/markdown", core.auditMarkdown(record));
    } catch (error) { report(error); }
  }

  // ---------- wiring ----------

  byId("add-tenant").addEventListener("click", () => {
    clearError();
    try {
      addTenant(byId("new-tenant").value.trim());
      byId("new-tenant").value = "";
      tenantChanged();
    } catch (error) { report(error); }
  });
  function tenantChanged() {
    const samples = [...state.tickets.values()];
    const box = byId("question");
    if (!box.value.trim() || samples.includes(box.value.trim())) box.value = state.tickets.get(tenant()) ?? "";
    refreshOthers();
    dropRun();
    renderFits();
  }
  byId("tenant").addEventListener("change", tenantChanged);
  byId("files").addEventListener("change", async (event) => {
    clearError();
    try { await addFiles([...event.target.files]); } catch (error) { report(error); }
    event.target.value = "";
  });
  const drop = byId("drop");
  for (const type of ["dragenter", "dragover", "dragleave", "drop"]) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.toggle("over", type === "dragenter" || type === "dragover");
    });
  }
  drop.addEventListener("drop", async (event) => {
    clearError();
    try { await addFiles([...event.dataTransfer.files]); } catch (error) { report(error); }
  });
  // A file dropped beside the target must not navigate away and lose the audit.
  for (const type of ["dragover", "drop"]) window.addEventListener(type, (event) => event.preventDefault());
  byId("paste-add").addEventListener("click", () => {
    clearError();
    try {
      if (!tenant()) throw new Error("Add a tenant first, then add its documents.");
      addDocument(tenant(), byId("paste-name").value.trim(), byId("paste-body").value);
      byId("paste-body").value = "";
      state.sample = false;
      dropIngest();
      renderDocuments();
    } catch (error) { report(error); }
  });
  byId("sample").addEventListener("click", (event) => guard(event.currentTarget, "Loading…", loadSample));
  byId("ingest").addEventListener("click", (event) => guard(event.currentTarget, "Ingesting…", ingest));
  byId("run").addEventListener("click", (event) => guard(event.currentTarget, "Running…", runQuestion));
  byId("isolate").addEventListener("click", (event) => guard(event.currentTarget, "Running…", isolate));
  for (const id of ["question", "budget", "topk"]) {
    byId(id).addEventListener("input", () => { dropRun(); renderFits(); });
  }
  byId("naive-k").addEventListener("input", renderLedger);
  byId("other").addEventListener("change", () => { state.isolation = null; byId("isolation").replaceChildren(); });
  byId("api").addEventListener("input", dropIngest);
  byId("export-json").addEventListener("click", () => exportAudit("json"));
  byId("export-md").addEventListener("click", () => exportAudit("md"));
  window.addEventListener("hashchange", revealTarget);
  document.addEventListener("click", (event) => {
    // Re-selecting the current hash fires no hashchange.
    const link = event.target.closest?.('a[href^="#chunk-"]');
    if (link && link.getAttribute("href") === location.hash) revealTarget();
  });
})();
