"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../core.js");

const chunk = (id, cost) => ({ source_id: id, token_cost: cost, metadata: {} });
const packet = (candidates, omitted, budget) => ({ candidates, token_budget: budget,
  context_tokens: candidates.reduce((t, c) => t + c.token_cost, 0),
  metadata: { retrieved_candidate_count: candidates.length + omitted.length, omitted_candidates: omitted } });
const all = [chunk("a", 50), chunk("b", 46), chunk("c", 20)];
const small = packet([all[0], all[2]], [{ rank: 2, source_id: "b" }], 80);
const full = packet(all, [], 1000);

test("ranked list restores ranks and shows the budget left at each skip", () => {
  const rows = core.rankedList(small, full);
  assert.deepEqual(rows.map((r) => [r.rank, r.selected, r.left]), [[1, true, 30], [2, false, 30], [3, true, 10]]);
  assert.equal(core.skipReason(rows[1]), "skipped: 46 > 30 left");
});

test("a corpus that changed between the two queries is refused", () => {
  assert.throws(() => core.rankedList(small, packet([all[1], all[0], all[2]], [], 1000)), /disagree/);
  assert.throws(() => core.rankedList(small, packet([all[0], all[1]], [], 1000)), /disagree/);
});

test("naive top-k sums by count and reports overflow", () => {
  assert.deepEqual(core.naiveTopK(core.rankedList(small, full), 2, 80), { k: 2, tokens: 96, overBudget: 16 });
});

test("isolation check separates cross-tenant and unattributed chunks", () => {
  const out = core.isolationCheck([chunk("x", 1), chunk("a", 1), chunk("z", 1)], new Set(["x"]), new Set(["a"]));
  assert.deepEqual(out, { returned: 3, crossTenant: ["a"], unknown: ["z"] });
});

test("superseded claims mirror the server rule", () => {
  assert.ok(core.claimsSuperseded({ status: " Retired " }));
  assert.ok(core.claimsSuperseded({ superseded_by: "x.md" }));
  assert.ok(!core.claimsSuperseded({ status: "active" }));
  assert.ok(!core.claimsSuperseded(undefined));
});

test("markdown export survives backticks and pipes", () => {
  const md = core.auditMarkdown({ generated_at: "t", ctxd_version: "v", api: "a", tenant: "n", corpus: "c",
    retrieval_mode: "lexical", top_k: 1, question: "```\nq", documents: [{ tenant: "n", source_path: "a|b.md",
      metadata: {}, rules: [], notes: [], chunks: [] }], ranked: [], omitted: [], warnings: [],
    packet: { token_budget: 1, context_tokens: 0, candidates: [] },
    ledger: { paste_everything_tokens: 0, packet_tokens: 0, naive: { k: 0, tokens: 0 } },
    isolation: null, example_oracle: null });
  assert.match(md, /````text\n```\nq\n````/);
  assert.match(md, /a\\\|b\.md/);
  assert.match(md, /ctxd selects evidence\. It does not write an answer\./);
});

test("text colours meet 4.5:1 on page and surface, light and dark", () => {
  const css = fs.readFileSync(path.join(__dirname, "../audit.css"), "utf8");
  const themes = [...css.matchAll(/:root \{([^}]*)\}/g)].map((m) =>
    Object.fromEntries([...m[1].matchAll(/--([a-z]+): (#[0-9a-f]{6});/g)].map((v) => [v[1], v[2]])));
  assert.equal(themes.length, 2);
  const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((t, c, i) => t + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const theme of themes) {
    for (const text of ["ink", "muted", "accent"]) {
      for (const ground of ["bg", "surface"]) {
        assert.ok(ratio(theme[text], theme[ground]) >= 4.5,
          `${text} on ${ground}: ${ratio(theme[text], theme[ground]).toFixed(2)}`);
      }
    }
  }
});
