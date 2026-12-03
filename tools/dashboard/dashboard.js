"use strict";

const byId = (id) => document.getElementById(id);
const form = byId("query-form");
const presets = [...form.querySelectorAll("[data-budget]")];
const view = byId("view");
const sampleButton = byId("sample");
const nav = document.querySelector(".navigator");
const sections = [
  ["incident", "Task"],
  ["packet", "Evidence"],
  ["window", "Context window"],
  ["comparison", "Compare"],
  ["evaluation", "Fixture evaluation"],
  ["technical", "Method"],
];
let selection = { kind: "incident" };
let current = null;
const history = [];
let active = null;
let state = "idle";
let fixture = null;
let fixtureError = false;


function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function setState(kind, label, message) {
  state = kind;
  const status = byId("status");
  status.dataset.kind = kind;
  status.replaceChildren(node("span", label, "state"), node("span", message));
  byId("mast-state").textContent = label;
  byId("mast-state").dataset.state = kind;
  byId("cancel").hidden = kind !== "loading";
  if (!["live", "empty", "excluded", "degraded"].includes(kind)) current = null;
  if (!current && selection.kind === "source") selection = { kind: "packet" };
  refreshSources();
  renderView();
  updateObservatory();
}

function stopActive() {
  const request = active;
  active = null;
  request?.controller.abort();
}

function syncPresets() {
  for (const button of presets) {
    button.setAttribute("aria-pressed", String(button.dataset.budget === byId("budget").value));
  }
}

function inputsChanged() {
  syncPresets();
  if (state === "error" || state === "idle" || state === "stale") return;
  stopActive();
  setState("stale", "Inputs changed", "Run again to see an updated packet.");
}

function submittedInputs() {
  let base;
  try {
    base = new URL(byId("endpoint").value);
  } catch {
    throw new Error("Enter a valid API URL in Request settings.");
  }
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error("Use an HTTP(S) API base URL without credentials, a query string, or a fragment.");
  }
  const query = byId("query").value.trim();
  const tenant = byId("tenant").value.trim();
  const budget = byId("budget").valueAsNumber;
  if (!query || !tenant || !Number.isSafeInteger(budget) || budget < 1) {
    throw new Error("Enter a question, tenant, and positive whole-number budget.");
  }
  return Object.freeze({
    query, tenant, budget,
    mode: byId("mode").value,
    endpoint: base.href.replace(/\/+$/, "") + "/v1/query",
  });
}

function submittedView(inputs) {
  const details = node("details", undefined, "submitted");
  details.append(node("summary", "Submitted inputs"));
  details.append(node("p", inputs.query));
  details.append(node("p", `Tenant ${inputs.tenant} · Requested ${inputs.mode} · Budget ${inputs.budget} est. tokens`, "meta"));
  details.append(node("p", inputs.endpoint, "meta"));
  return details;
}

function responseState(packet) {
  const meta = packet.metadata ?? {};
  if (packet.candidates.length === 0) {
    if (meta.retrieved_candidate_count === 0) return ["empty", "Live API · Empty", "No evidence retrieved."];
    if (meta.retrieved_candidate_count > 0 && meta.dropped_due_to_budget === meta.retrieved_candidate_count) {
      return ["excluded", "Live API · No excerpts fit", "The search returned excerpts. The budget was too small to include any."];
    }
    return ["empty", "Live API · Empty packet", "The API returned no selected excerpts."];
  }
  if (meta.warnings?.length) return ["degraded", "Live API · Warnings", "The server returned excerpts and warnings for review."];
  return ["live", "Live API", "Selected excerpts in rank order. Check the omitted list for evidence the budget dropped."];
}

function selectView(kind, index) {
  selection = { kind, index };
}

function pick(kind, index) {
  selectView(kind, index);
  renderView(true);
}

function navButton(name, kind, index) {
  const button = node("button", undefined, "nav-item");
  button.type = "button";
  button.dataset.kind = kind;
  if (index !== undefined) button.dataset.index = index;
  const order = sections.findIndex(([section]) => section === kind);
  const marker = node("span", index === undefined ? String(order + 1).padStart(2, "0") : "·", "marker");
  marker.setAttribute("aria-hidden", "true");
  button.append(marker, node("span", name));
  button.addEventListener("click", () => pick(kind, index));
  return button;
}

function sourceName(candidate) {
  return candidate.metadata?.source_path || candidate.source_id || "Source unavailable";
}

function lineRange(candidate) {
  const { start_line, end_line } = candidate.metadata ?? {};
  return Number.isInteger(start_line) && Number.isInteger(end_line)
    ? `Lines ${start_line}–${end_line}`
    : "Line range unavailable";
}

function refreshSources() {
  const sources = byId("sources");
  const hadFocus = sources.contains(document.activeElement);
  const candidates = current?.response.context.candidates ?? [];
  sources.replaceChildren(...candidates.map((candidate, index) =>
    navButton(sourceName(candidate), "source", index)));
  byId("source-nav").hidden = !candidates.length;
  if (hadFocus) nav.querySelector('[data-kind="packet"]').focus();
}

nav.addEventListener("keydown", (event) => {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const buttons = [...nav.querySelectorAll("button")].filter(button => !button.closest("[hidden]"));
  const index = buttons.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: buttons.length - 1 }[event.key];
  buttons[Math.max(0, Math.min(next, buttons.length - 1))].focus();
});

function viewHeading(target, label, heading, className) {
  target.append(node("p", label, "chrome kicker"), node("h1", heading, className));
}

function incidentView(target) {
  viewHeading(target, "Fictional case · INC-217", "AP export failed with E417");
  target.append(
    node("p", "Northline Components’ overnight accounts-payable export stopped. 48 invoices are queued and the rerun is on hold.", "lede"),
    node("p", "Gather the files an analyst needs to check the active mapping, look for a prior batch, and decide what to do next.", "boundary"),
  );
  const actions = node("div", undefined, "actions");
  actions.append(sampleButton);
  target.append(actions);
}

function excerptBody(candidate) {
  const fragment = document.createDocumentFragment();
  fragment.append(
    node("p", `${lineRange(candidate)} · ${candidate.token_cost} est. tokens`, "meta"),
  );
  const labels = [["status", "Status"], ["revision", "Revision"], ["version", "Version"],
    ["effective_date", "Effective date"], ["superseded_by", "Superseded by"]];
  const claims = labels.flatMap(([key, label]) => {
    const value = candidate.metadata?.source_metadata?.[key];
    return value === undefined || value === null || value === "" ? [] : [`${label}: ${value}`];
  });
  if (claims.length) fragment.append(node("p", `Source-supplied · ${claims.join(" · ")}`, "meta source-claims"));
  fragment.append(node("pre", candidate.content, "excerpt"));
  return fragment;
}

function questionView(query) {
  const question = node("p", undefined, "submitted-question");
  question.append(node("span", "Submitted question", "chrome"), node("span", query));
  return question;
}

function sourceView(target, candidate) {
  viewHeading(target, "Returned excerpt", sourceName(candidate), "filename");
  target.append(
    excerptBody(candidate),
    questionView(current.inputs.query),
    warningsView(current.response.context),
    node("p", "Check the source before relying on it.", "review-note"),
  );
  const back = node("button", "All returned excerpts", "text-action");
  back.type = "button";
  back.addEventListener("click", () => {
    pick("packet");
    nav.querySelector('[data-kind="packet"]').focus({ preventScroll: true });
  });
  target.append(back);
}

function totalsView(packet) {
  const meta = packet.metadata ?? {};
  const summary = node("p", undefined, "packet-summary");
  summary.append(node("strong", `${packet.context_tokens} / ${packet.token_budget}`));
  summary.append(node("span", "estimated tokens"));
  const selected = meta.selected_candidate_count ?? packet.candidates.length;
  const retrieved = meta.retrieved_candidate_count;
  summary.append(node("span", retrieved === undefined ? `${selected} selected` : `${selected} of ${retrieved} selected`));
  if (meta.dropped_due_to_budget !== undefined) {
    summary.append(node("span", `${meta.dropped_due_to_budget} omitted by budget`));
  }
  for (const omitted of meta.omitted_candidates ?? []) {
    summary.append(node("span", `omitted #${omitted.rank}: ${omitted.source_path} (${omitted.token_cost} tokens)`));
  }
  return summary;
}

function warningsView(packet) {
  const warnings = node("ul", undefined, "warnings");
  warnings.setAttribute("aria-label", "Server warnings");
  for (const warning of packet.metadata?.warnings ?? []) {
    warnings.append(node("li", `Server warning · ${warning}`));
  }
  warnings.hidden = !warnings.children.length;
  return warnings;
}

function packetView(target) {
  if (state === "sample") {
    viewHeading(target, "Illustrative sample", "runbook-ap.md", "filename");
    target.append(node("p", "Excerpt from line 2", "meta"));
    target.append(node("pre", "Verify the active vendor mapping for the affected company code.", "excerpt"));
    return;
  }
  const isWindow = selection.kind === "window";
  viewHeading(target, isWindow ? "Downstream handoff" : "From this request", isWindow ? "Context packet" : "Returned evidence");
  if (!current) {
    if (state === "loading" && active) target.append(questionView(active.inputs.query));
    else target.append(node("p", "Run the query to view returned excerpts and estimated token totals."));
    return;
  }
  const { inputs, response } = current;
  const packet = response.context;
  target.append(
    ...(isWindow ? [totalsView(packet)] : []),
    ...(isWindow ? [node("p", `Tenant ${inputs.tenant} · ${inputs.mode} requested · ${packet.metadata?.retrieval_type ?? "Unknown"} returned`, "meta")] : []),
    questionView(inputs.query),
    submittedView(inputs),
    warningsView(packet),
  );
  if (isWindow) target.append(node("p", "The packet is a handoff. Review relevance and freshness before acting.", "boundary"));
  const list = node("ol", undefined, "packet-list");
  for (const [index, candidate] of packet.candidates.entries()) {
    const item = node("li");
    const button = node("button", undefined, "evidence-row");
    const source = node("span", undefined, "evidence-identity");
    source.append(node("strong", sourceName(candidate)), node("span", lineRange(candidate), "meta"));
    const preview = candidate.content.trim().split(/\n/).find(line => line.trim() && !/^#+\s/.test(line.trim())) ?? candidate.content;
    button.append(node("span", String(index + 1).padStart(2, "0"), "row-rank"), source,
      node("span", preview.trim(), "row-preview"));
    button.setAttribute("aria-label", `Inspect ${sourceName(candidate)}, ${lineRange(candidate)}`);
    button.type = "button";
    button.addEventListener("click", () => {
      pick("source", index);
      byId("sources").children[index].focus({ preventScroll: true });
    });
    item.append(button);
    list.append(item);
  }
  target.append(list);
}

function comparisonView(target) {
  viewHeading(target, "Last two successful API responses", "Budget comparison");
  if (history.length < 2) {
    target.append(node("p", "Run the query at 600, then again at 64, to compare two server responses."));
    return;
  }
  const [earlier, latest] = history;
  const differing = ["query", "tenant", "mode", "endpoint"].filter(key => earlier.inputs[key] !== latest.inputs[key]);
  const note = differing.length
    ? `Inputs differ in ${differing.join(", ")}. Budget is not an isolated variable.`
    : earlier.inputs.budget === latest.inputs.budget
      ? "Submitted inputs, including budget, match."
      : "Only the submitted budget differs.";
  target.append(node("p", note, "meta"));

  const summaries = node("div", undefined, "compare-summaries");
  for (const [title, record] of [["Earlier", earlier], ["Latest", latest]]) {
    const section = node("section");
    section.append(
      node("h2", title),
      node("p", `HTTP ${record.status} · ${responseState(record.response.context)[1]}`, "meta"),
      totalsView(record.response.context),
      submittedView(record.inputs),
      warningsView(record.response.context),
    );
    summaries.append(section);
  }
  target.append(summaries);

  const groups = new Map();
  for (const [column, record] of history.entries()) {
    for (const [index, candidate] of record.response.context.candidates.entries()) {
      // Only match identifiable chunks within the same tenant and endpoint.
      const key = candidate.source_id
        ? JSON.stringify([record.inputs.tenant, record.inputs.endpoint, candidate.source_id])
        : JSON.stringify([column, index]);
      if (!groups.has(key)) groups.set(key, { label: `${sourceName(candidate)} · ${lineRange(candidate)}`, columns: [null, null] });
      groups.get(key).columns[column] = candidate;
    }
  }
  if (!groups.size) return;
  const dialog = node("dialog", undefined, "snapshot-excerpt");
  dialog.setAttribute("aria-labelledby", "snapshot-title");
  const close = node("button", "Close excerpt");
  close.type = "button";
  close.autofocus = true;
  close.addEventListener("click", () => dialog.close());
  const dialogBody = node("div");
  dialog.append(close, dialogBody);
  function inspectSnapshot(candidate, column) {
    const record = [earlier, latest][column];
    const heading = node("h2", sourceName(candidate));
    heading.id = "snapshot-title";
    dialogBody.replaceChildren(
      node("p", `${column === 0 ? "Earlier" : "Latest"} response · budget ${record.inputs.budget}`, "chrome"),
      heading, excerptBody(candidate), submittedView(record.inputs),
    );
    dialog.showModal();
  }
  const table = node("table", undefined, "compare-table");
  table.setAttribute("aria-label", "Returned excerpt presence by API response");
  const header = table.createTHead().insertRow();
  for (const title of ["Excerpt", "Earlier", "Latest"]) {
    const cell = node("th", title);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  for (const { label, columns } of groups.values()) {
    const row = body.insertRow();
    const name = node("th", label);
    name.scope = "row";
    row.append(name);
    for (const [column, candidate] of columns.entries()) {
      const cell = node("td", candidate ? undefined : "Absent", candidate ? "present" : "");
      if (candidate) {
        const button = node("button", "Returned", "presence");
        button.type = "button";
        button.setAttribute("aria-label", `Inspect ${column === 0 ? "earlier" : "latest"} excerpt from ${sourceName(candidate)}`);
        button.addEventListener("click", () => inspectSnapshot(candidate, column));
        cell.append(button);
      }
      row.append(cell);
    }
  }
  target.append(table, dialog, node(
    "p",
    "A smaller packet may omit useful evidence. A larger one may include material that needs further review.",
    "comparison-lesson",
  ));
}

// Mirrors the inclusive, whole-span containment in ctxd.app.evals.packet.
// Keep identical to _WHITESPACE in ctxd/app/evals/packet.py (tests/test_whitespace_parity.py).
const WHITESPACE = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/gu;

function fixtureMatches(task, packet) {
  const sources = new Map(fixture.documents.filter(doc => doc.tenant_id === task.tenant_id)
    .map(doc => [doc.source_path, doc]));
  const ids = new Set([...sources.values()].map(doc => doc.document_id));
  const seen = new Set();
  const returned = [];
  for (const [index, candidate] of packet.candidates.entries()) {
    const meta = candidate.metadata ?? {};
    const expected = sources.get(meta.source_path);
    if (!expected) {
      if (ids.has(meta.document_id)) throw new Error("A fixture document has a mismatched path.");
      continue;
    }
    const { start_line: first, end_line: last } = meta;
    if (candidate.source_type !== "document" || meta.document_id !== expected.document_id ||
        meta.document_content_hash !== expected.content_hash || !Number.isSafeInteger(first) ||
        !Number.isSafeInteger(last) || first < 1 || last < first) {
      throw new Error(`The response lacks matching fixture provenance for ${meta.source_path}.`);
    }
    const text = candidate.content.replace(WHITESPACE, " ").replace(/^ +| +$/g, "");
    const key = JSON.stringify([meta.source_path, first, last, text]);
    if (!seen.has(key)) returned.push({ index, path: meta.source_path, first, last, text });
    seen.add(key);
  }
  return spans => spans.flatMap(span => returned
    .filter(entry => entry.path === span.source_path &&
      entry.first <= span.start_line && span.end_line <= entry.last && entry.text.includes(span.text))
    .map(entry => ({ ...entry, span })));
}

function fixtureLink(match) {
  const { span, index, first, last } = match;
  const label = span.start_line === span.end_line ? `line ${span.start_line}`
    : `lines ${span.start_line}–${span.end_line}`;
  const chunk = first !== span.start_line || last !== span.end_line
    ? ` in returned lines ${first}–${last}` : "";
  const from = span.start_line === span.end_line ? `L${span.start_line}`
    : `L${span.start_line}–${span.end_line}`;
  const locator = chunk ? `${from} in L${first}–${last}` : from;
  const button = node("button", `${span.source_path} · ${locator}`, "text-action fixture-link");
  button.type = "button";
  button.setAttribute("aria-label", `${span.source_path} · ${label}${chunk}`);
  button.addEventListener("click", () => {
    pick("source", index);
    nav.querySelector(`[data-kind="source"][data-index="${index}"]`).focus({ preventScroll: true });
  });
  return button;
}

function evaluationView(target) {
  viewHeading(target, "Fictional · Human-authored labels", "Fixture evaluation");
  if (!fixture) {
    target.append(node("p", fixtureError ? "The fixture annotations could not be loaded."
      : "Loading local fixture annotations…", "review-note"));
    return;
  }
  if (!current) {
    target.append(node("p", "Run an annotated task to check its live packet. The default E417 question is annotated.", "lede"),
      node("p", "This view uses the current response. Samples and previous packets do not count.", "review-note"));
    return;
  }

  const { inputs, response } = current;
  const packet = response.context;
  const task = fixture.tasks.find(task => task.question === inputs.query && task.tenant_id === inputs.tenant);
  if (!task) {
    target.append(node("p", "This submitted question and tenant have no fixture labels.", "lede"),
      submittedView(inputs));
    return;
  }

  target.append(node("p", task.purpose, "lede"), questionView(inputs.query),
    node("p", `${fixture.version} · ${task.task_id} · ${inputs.tenant} · ${inputs.mode} · ${inputs.budget} max est. tokens`, "meta"),
    totalsView(packet), warningsView(packet));
  let match;
  try {
    if (packet.token_budget !== inputs.budget || packet.metadata?.requested_mode !== inputs.mode ||
        response.metadata?.tenant_id !== inputs.tenant) {
      throw new Error("The response does not confirm the submitted tenant, mode, and budget.");
    }
    match = fixtureMatches(task, packet);
  } catch (error) {
    target.append(node("p", `Coverage unavailable. ${error.message}`, "review-note"));
    return;
  }

  const results = task.required.map(item => ({ ...item, matches: match(item.alternatives) }));
  const count = results.filter(item => item.matches.length).length;
  const summary = results.length
    ? `${count} of ${results.length} required items present`
    : "Coverage not applicable · no required items";
  target.append(node("h2", summary, "fixture-summary"));

  const list = node("ul", undefined, "fixture-items");
  for (const item of results) {
    const row = node("li");
    row.dataset.item = item.item_id;
    row.dataset.present = String(Boolean(item.matches.length));
    row.append(node("span", item.matches.length ? "Present" : "Missing", "fixture-mark"),
      node("strong", item.label));
    for (const hit of item.matches) row.append(fixtureLink(hit));
    list.append(row);
  }
  if (results.length) target.append(list);
  for (const [label, spans] of [["Archived spans", task.archived], ["Distractor spans", task.distractors]]) {
    const hits = match(spans ?? []);
    if (!hits.length) continue;
    const group = node("p", undefined, "fixture-annotations");
    group.append(node("strong", label + " · fixture labels"));
    for (const hit of hits) group.append(fixtureLink(hit));
    target.append(group);
  }
  target.append(node("p", "Coverage checks the fixture labels against this packet. Missing items have no established omission reason. The reviewer or downstream consumer still judges the evidence and decides what to do.", "review-note"));
}

function technicalView(target) {
  viewHeading(target, "Retrieval & assembly", "Method");
  target.append(
    node("p", "Lexical scores use BM25 with tenant chunk statistics and query-term frequency. Semantic scores use cosine similarity. These ranking signals do not establish relevance, freshness, or truth."),
    node("p", "Estimated tokens used is the sum of the returned chunks’ costs. The maximum budget is a cap. The bar represents those costs in returned order, with unused capacity left blank."),
    byId("equations").content.cloneNode(true),
  );
  if (!current) return;
  const { request_id, trace_id, context } = current.response;
  const { candidates, ...packet } = context;
  const scores = candidates.map(({ content, ...candidate }) => candidate);
  const details = node("details");
  details.append(
    node("summary", "Latest packet diagnostics"),
    submittedView(current.inputs),
    node("p", "Metrics include ctxd_context_tokens_selected and ctxd_context_candidates_dropped_total.", "meta"),
    node("pre", JSON.stringify({
      request_id, trace_id, http_status: current.status, ...packet, candidates: scores,
    }, null, 2), "tech-data"),
  );
  target.append(details);
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const motionButton = byId("motion");
let motionEnabled = true;

function syncMotion() {
  const enabled = motionEnabled && !reducedMotion.matches;
  motionButton.setAttribute("aria-pressed", String(enabled));
  motionButton.setAttribute("aria-disabled", String(reducedMotion.matches));
  motionButton.textContent = reducedMotion.matches ? "Motion off · system" : enabled ? "Motion on" : "Motion off";
  document.documentElement.classList.toggle("motion-active", enabled && !document.hidden);
  if (!enabled) stopMotion();
}

motionButton.addEventListener("click", () => {
  if (reducedMotion.matches) return;
  motionEnabled = !motionEnabled;
  syncMotion();
});

function animate(element, frames, durationToken) {
  for (const animation of element.getAnimations()) animation.cancel();
  if (document.hidden || !motionEnabled || reducedMotion.matches || !element.getClientRects().length) return;
  const duration = parseFloat(getComputedStyle(element).getPropertyValue(durationToken));
  if (duration > 0) element.animate(frames, { duration, easing: "ease-out" });
}

function stopMotion() {
  for (const element of [view, byId("request-light"), byId("handoff"), byId("packet-rim-light")]) {
    for (const animation of element.getAnimations()) animation.cancel();
  }
}
document.addEventListener("visibilitychange", () => {
  syncMotion();
  if (document.hidden) stopMotion();
});
reducedMotion.addEventListener("change", syncMotion);

function renderView(transition = false) {
  const panel = node("section", undefined, "view");
  panel.dataset.view = selection.kind;
  const candidate = current?.response.context.candidates[selection.index];
  view.closest(".terminal").dataset.section = selection.kind;
  for (const button of nav.querySelectorAll("button")) {
    const selected = button.dataset.kind === selection.kind &&
      (selection.kind !== "source" || Number(button.dataset.index) === selection.index);
    if (selected) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
    if (button.dataset.kind === "source") button.firstElementChild.textContent = selected ? "▸" : "·";
  }
  switch (selection.kind) {
    case "incident": incidentView(panel); break;
    case "source": sourceView(panel, candidate); break;
    case "comparison": comparisonView(panel); break;
    case "technical": technicalView(panel); break;
    case "evaluation": evaluationView(panel); break;
    default: packetView(panel);
  }
  view.replaceChildren(panel);
  if (transition) {
    view.closest(".terminal-body").scrollTop = 0;
    animate(view, [{ opacity: .8 }, { opacity: 1 }], "--entry");
  }
}

function displayResponse(record) {
  current = record;
  history.push(record);
  if (history.length > 2) history.shift();
  if (selection.kind === "packet" && record.response.context.candidates.length) {
    selectView("source", 0);
  }
  setState(...responseState(record.response.context));
  animate(byId("handoff"), [
    { opacity: 0, top: "0%" },
    { opacity: 1, offset: .16 },
    { opacity: 1, offset: .82 },
    { opacity: 0, top: "100%" },
  ], "--handoff");
  animate(byId("packet-rim-light"), [
    { opacity: .45 }, { opacity: 1, offset: .42 }, { opacity: 1 },
  ], "--handoff");
}
function updateObservatory() {
  const packet = current?.response.context;
  const meta = packet?.metadata ?? {};
  const inputs = current?.inputs ?? (state === "loading" ? active?.inputs : null);
  byId("runtime-map").dataset.state = packet ? "response" : state;
  document.querySelector(".mission").dataset.state = packet ? "response" : state;
  const labels = {
    loading: "Request submitted · waiting for API",
    error: "Request failed · no packet displayed",
    stale: "Inputs changed. Run again to see a new packet.",
    sample: "Sample excerpt. Run a query for live results.",
  };
  byId("map-status").hidden = Boolean(packet);
  byId("map-status").textContent = packet
    ? ""
    : labels[state] ?? "Ready for a query";
  byId("window-used").textContent = packet?.context_tokens ?? "—";
  byId("window-budget").textContent = packet
    ? `Estimated tokens used · ${packet.token_budget} max`
    : inputs ? `Submitted budget · ${inputs.budget} est. tokens` : "Awaiting a live packet";
  const requestLabel = byId("window-request");
  requestLabel.hidden = !packet;
  requestLabel.textContent = packet ? `Submitted ${inputs.mode} · budget ${inputs.budget}` : "";
  byId("window-payload").hidden = !packet;
  byId("window-selected").textContent = packet ? meta.selected_candidate_count ?? packet.candidates.length : "";
  byId("window-omitted").textContent = meta.dropped_due_to_budget ?? "Unreported";
  byId("window-warnings").textContent = meta.warnings?.length ?? 0;
  byId("window-warning-list").replaceChildren(...(packet ? [warningsView(packet)] : []));
  updateSourcePaths(packet?.candidates.length ?? 0, Boolean(packet));

  const bar = byId("window-segments");
  bar.replaceChildren();
  for (const chunk of packet?.candidates ?? []) {
    const segment = node("span");
    segment.style.width = `${100 * chunk.token_cost / packet.token_budget}%`;
    bar.append(segment);
  }
  const allFit = meta.retrieved_candidate_count > 0 &&
    meta.selected_candidate_count === meta.retrieved_candidate_count && meta.dropped_due_to_budget === 0;
  byId("budget-explanation").textContent = allFit
    ? "All excerpts fit. A different budget can return the same packet."
    : packet?.candidates.length
      ? "The bar shows estimated token use against the budget."
      : "The returned packet contains no excerpts.";

  for (const id of ["request-light", "handoff", "packet-rim-light"]) {
    for (const animation of byId(id).getAnimations()) animation.cancel();
  }
}

function updateSourcePaths(count, hasResponse) {
  const group = byId("feed-paths");
  group.replaceChildren();
  if (!count && hasResponse) return;
  const svg = "http://www.w3.org/2000/svg";
  // Up to three schematic feeds. The segment bar is the complete packet breakdown.
  for (const y of (hasResponse ? [106, 141, 176].slice(0, count) : [106, 141, 176])) {
    const path = document.createElementNS(svg, "path");
    path.setAttribute("d", `M40 ${y} C81 ${y} 84 141 123 141`);
    const dot = document.createElementNS(svg, "circle");
    dot.setAttribute("cx", "40");
    dot.setAttribute("cy", y);
    dot.setAttribute("r", "1.9");
    group.append(path, dot);
  }
}

function paintSky() {
  const canvas = byId("starfield");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);

  let seed = 7211;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bell = () => random() + random() + random() + random() - 2;
  function point(x, y, radius, opacity) {
    const readingArea = x > .17 && x < .65 && y > .21 && y < .82;
    ctx.fillStyle = `rgba(227,235,245,${opacity * (readingArea ? .27 : 1)})`;
    ctx.beginPath();
    ctx.arc(x * width, y * height, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  const count = Math.min(1020, Math.round(width * height / 1480));
  for (let i = 0; i < count; i += 1) {
    point(random(), random(), .25 + random() ** 4 * .95, .1 + random() ** 3 * .52);
  }
  for (let i = 0; i < count * 1.4; i += 1) {
    const x = .72 + bell() * .25;
    const y = .22 - (x - .69) * .56 + bell() * .085;
    point(x, y, .18 + random() ** 3 * .8, .035 + random() ** 3 * .28);
  }
}
let skyFrame;
window.addEventListener("resize", () => {
  cancelAnimationFrame(skyFrame);
  skyFrame = requestAnimationFrame(paintSky);
});
paintSky();

function checkPacket(response) {
  const packet = response?.context;
  if (!packet || !Array.isArray(packet.candidates) ||
      !Number.isSafeInteger(packet.context_tokens) || !Number.isSafeInteger(packet.token_budget) ||
      packet.candidates.some((candidate) => typeof candidate?.content !== "string") ||
      (packet.metadata?.warnings !== undefined && !Array.isArray(packet.metadata.warnings))) {
    throw new Error("The API response did not contain a readable context packet.");
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  stopActive();
  if (selection.kind !== "evaluation") selectView("packet");
  let inputs;
  try {
    inputs = submittedInputs();
  } catch (error) {
    setState("error", "Input error", error.message);
    return;
  }

  const request = { controller: new AbortController(), inputs };
  active = request;
  setState("loading", "Request submitted", `Waiting for the API · ${inputs.tenant} · budget ${inputs.budget}`);
  animate(byId("request-light"), [
    { opacity: 0, transform: "translateX(-19px)" },
    { opacity: 1, offset: .7, transform: "translateX(0)" },
    { opacity: 0, transform: "translateX(0)" },
  ], "--signal");
  const timeout = setTimeout(() => {
    if (active !== request) return;
    stopActive();
    setState("error", "Request timed out", "The browser stopped waiting for the API after 15 seconds.");
  }, 15000);
  try {
    const result = await fetch(inputs.endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: request.controller.signal,
      headers: { "Content-Type": "application/json", "x-tenant-id": inputs.tenant },
      body: JSON.stringify({
        query: inputs.query,
        tenant_id: inputs.tenant,
        retrieval_mode: inputs.mode,
        max_context_tokens: inputs.budget,
      }),
    });
    if (active !== request) return;
    if (!result.ok) throw new Error(`The API returned HTTP ${result.status}. Check the API and submitted inputs, then retry.`);
    const response = await result.json();
    if (active !== request) return;
    checkPacket(response);
    displayResponse({ inputs, response, status: result.status });
  } catch (error) {
    if (active !== request) return;
    const message = error instanceof TypeError
      ? "Could not reach the API. Check the base URL, server readiness, and CORS."
      : error instanceof SyntaxError ? "The API did not return valid JSON." : error.message;
    setState("error", "Request failed", message);
  } finally {
    clearTimeout(timeout);
    if (active === request) active = null;
  }
});

form.addEventListener("input", inputsChanged);
for (const button of presets) {
  button.addEventListener("click", () => {
    if (byId("budget").value === button.dataset.budget) return;
    byId("budget").value = button.dataset.budget;
    inputsChanged();
  });
}
byId("cancel").addEventListener("click", () => {
  stopActive();
  setState("stale", "Request cancelled", "Run again when ready.");
  byId("run").focus();
});
sampleButton.addEventListener("click", () => {
  stopActive();
  selectView("packet");
  setState("sample", "Illustrative sample", "Built-in fictional excerpt · no live query for this view.");
  nav.querySelector('[data-kind="packet"]').focus();
});
byId("compare-packets").addEventListener("click", () => {
  pick("comparison");
  nav.querySelector('[data-kind="comparison"]').focus({ preventScroll: true });
});
for (const [kind, name] of sections) byId("sections").append(navButton(name, kind));
syncPresets();
syncMotion();
document.documentElement.classList.toggle("native-math", CSS.supports("math-style", "normal"));
setState("idle", "Ready to query", "Run a query to retrieve source excerpts.");

fetch("fixture-evaluation.json", { credentials: "omit" })
  .then(result => {
    if (!result.ok) throw new Error("Fixture annotations unavailable");
    return result.json();
  })
  .then(manifest => { fixture = manifest; })
  .catch(() => { fixtureError = true; })
  .finally(() => {
    if (selection.kind === "evaluation") renderView();
  });
