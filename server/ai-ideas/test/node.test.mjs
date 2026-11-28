// Test the trusted laptop node (/node/*): token required, work queue, gift map scores for pool ideas only,
// new ideas checked like AI ideas (brands, 13+ words, repeats), dry runs write nothing, daily caps, and the
// cloud's nightly jobs skip what the laptop already did.
// Run: node server/ai-ideas/test/node.test.mjs   (Node 22 or newer)
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const T = worker._test;
const sql = new DatabaseSync(":memory:");
for (const f of readdirSync(dir + "/migrations").sort()) sql.exec(readFileSync(dir + "/migrations/" + f, "utf8"));
sql.exec("CREATE TABLE IF NOT EXISTS ai_use (k TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, exp INTEGER NOT NULL)");
sql.exec("CREATE TABLE IF NOT EXISTS idea_factors (key TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, f TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', day TEXT NOT NULL)");
const named = args => { const o = {}; args.forEach((v, i) => o["?" + (i + 1)] = v); return o; };
const prep = (q, a) => /\?\d/.test(q) ? [sql.prepare(q), [named(a)]] : [sql.prepare(q), a];
const stmt = q => { const st = { q, args: [], bind(...a) { st.args = a; return st; },
  async run() { const [p, a] = prep(q, st.args); return p.run(...a); },
  async all() { const [p, a] = prep(q, st.args); return { results: p.all(...a) }; },
  async first() { const [p, a] = prep(q, st.args); return p.get(...a) ?? null; } }; return st; };
const DB = { prepare: stmt, async batch(list) { for (const s of list) await s.run(); } };
let aiCalls = 0;
const AI = { async run() { aiCalls++; return { response: "[]" }; } };
const TOKEN = "x".repeat(40);
const env = { DB, AI, NODE_TOKEN: TOKEN, ALLOWED_ORIGINS: "https://shopmysticstudio.github.io" };
const call = async (path, body, tok = TOKEN, extra = {}) => {
  const h = { "content-type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}), ...extra };
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: h }), env, { waitUntil() {} });
  return [r.status, await r.json()];
};
const day = new Date().toISOString().slice(0, 10);
const count = t => sql.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
for (let i = 0; i < 5; i++) sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES ('idea ${i}', 'Idea ${i}', 'Tech', 10, 20, 1, 0, 0, 0, '${day}', '${day}')`);
sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, first_day, last_day) VALUES ('watercolor paint set', 'Watercolor paint set', 'Art', 20, 40, 2, '${day}', '${day}')`);
sql.exec(`INSERT INTO finding_gaps (term, n, last_day) VALUES ('weather', 3, '${day}'), ('crochet', 1, '${day}')`);

// No token, a wrong token, a short secret, or NODE off: looks like nothing is there.
assert.equal((await call("/node/work", {}, ""))[0], 404);
assert.equal((await call("/node/work", {}, "y".repeat(40)))[0], 404);
env.NODE_TOKEN = "short"; assert.equal((await call("/node/work", {}, "short"))[0], 404); env.NODE_TOKEN = TOKEN;
env.NODE = "off"; assert.equal((await call("/node/work", {}))[0], 404); delete env.NODE;
// Works with no browser Origin header, and website origins don't change that.
let [s, b] = await call("/node/hello", {});
assert.equal(s, 200); assert.equal(b.ok, true);
// Other routes still need an allowed origin.
assert.equal((await call("/pool", {}))[0], 403);

// Work: unscored ideas, unfilled gaps (biggest first), category counts, titles for dedupe.
[s, b] = await call("/node/work", { map: 10, gaps: 5 });
assert.equal(s, 200);
assert.equal(b.map.length, 6); assert.deepEqual(b.gaps.map(g => g.term), ["weather", "crochet"]);
assert.equal(b.cats.Tech, 5); assert.equal(b.cats.Art, 1); assert.ok(b.titles.includes("Watercolor paint set"));
assert.ok(b.interests.includes("Pets")); assert.equal(b.left.ideas, 3000);

// Factors: only for ideas in the pool; values clamped; dry writes nothing.
const fs = [{ t: "Idea 1", c: "Tech", kid: 0, teen: 1, adult: 1, hands: 9, social: 1, lasting: 3, outdoor: 0, skill: 1, ints: ["Tech", "Nonsense"] },
  { t: "Not in pool", c: "Tech", teen: 1 }];
[s, b] = await call("/node/factors", { model: "qwen3.5:9b", items: fs, dry: true });
assert.equal(b.ok, 1); assert.equal(b.saved, 0); assert.equal(count("idea_factors"), 0);
[s, b] = await call("/node/factors", { model: "qwen3.5:9b", items: fs });
assert.equal(b.saved, 1); assert.equal(b.skipped, 1);
const row = sql.prepare("SELECT * FROM idea_factors").get();
assert.equal(row.key, "idea 1"); assert.equal(row.model, "node:qwen3.5:9b");
assert.deepEqual(JSON.parse(row.f), { age: [0, 1, 1], hands: 4, social: 1, lasting: 3, outdoor: 0, skill: 1, ints: ["Tech"] });

// Ideas: checks and dedupe.
const ideas = [
  { title: "Rain gauge with digital display", category: "Outdoors", lo: 20, hi: 40, why: "Tracks rainfall for a weather fan", search: "digital rain gauge" },
  { title: "watercolor paint set", category: "Art", lo: 15, hi: 30, why: "Repeat of a pool idea", search: "watercolor" },
  { title: "Paint set watercolor", category: "Art", lo: 15, hi: 30, why: "Same words, other order", search: "watercolor" },
  { title: "Bluey cloud lamp", category: "Room", lo: 20, hi: 30, why: "Brand name", search: "lamp" },
  { title: "Craft beer tasting kit", category: "Food", lo: 30, hi: 50, why: "Not for 13 plus", search: "beer" },
  { title: "Storm glass weather predictor", category: "Science", lo: 15, hi: 30, why: "Crystals change with the weather", search: "storm glass" },
  { title: "Cloud identification poster", category: "Science", lo: 10, hi: 20, why: "Learn every cloud type at a glance", search: "cloud chart poster" },
  { title: "Free thing", category: "Other", lo: 0, hi: 0, why: "No price", search: "x" }];
[s, b] = await call("/node/ideas", { term: "weather", source: "gap", ideas, dry: true });
assert.equal(s, 200); assert.equal(b.saved, 0); assert.equal(count("gap_ideas"), 0);
assert.deepEqual(b.ok.map(i => i.title), ["Rain gauge with digital display", "Storm glass weather predictor", "Cloud identification poster"]);
assert.equal(b.dropped.brand, 1); assert.equal(b.dropped.adult, 1); assert.equal(b.dropped.repeat, 2); assert.equal(b.dropped.price, 1);
assert.equal(sql.prepare("SELECT filled_day FROM finding_gaps WHERE term = 'weather'").get().filled_day, "");
assert.equal((sql.prepare("SELECT n FROM ai_use WHERE k LIKE 'node:ideas:%'").get() || {}).n, undefined, "dry run counts nothing");
[s, b] = await call("/node/ideas", { term: "weather", source: "gap", ideas });
assert.equal(b.saved, 3);
assert.equal(sql.prepare("SELECT filled_day FROM finding_gaps WHERE term = 'weather'").get().filled_day, day);
assert.deepEqual(sql.prepare("SELECT DISTINCT src FROM gap_ideas").all().map(r => r.src), ["node:gap"]);
// Sending the same ideas again: all repeats now.
[s, b] = await call("/node/ideas", { term: "weather", source: "gap", ideas });
assert.equal(b.saved, 0); assert.equal(count("gap_ideas"), 3);
// Console ideas need a plain word; a brand or junk term is refused.
assert.equal((await call("/node/ideas", { term: "bluey", ideas }))[0], 400);
assert.equal((await call("/node/ideas", { term: "<b>", ideas }))[0], 400);
[s, b] = await call("/node/ideas", { term: "teen art", source: "console", ideas: [{ title: "Gouache paint set", category: "Art", lo: 20, hi: 45, why: "Bold matte colors for painting", search: "gouache set" }] });
assert.equal(b.saved, 1);
assert.equal(sql.prepare("SELECT src FROM gap_ideas WHERE key = 'gouache paint set'").get().src, "node:console");

// The new ideas reach the phones' pool, and the nightly jobs skip the gap and the scored idea.
const pool = await T.poolList(DB);
assert.ok(pool.pool.some(p => p.t === "Storm glass weather predictor" && p.gap === "weather"));
[s, b] = await call("/node/work", { map: 50 });
assert.ok(!b.map.some(m => m.t === "Idea 1")); assert.ok(b.map.some(m => m.t === "Gouache paint set"));
assert.deepEqual(b.gaps.map(g => g.term), ["crochet"]);
assert.equal(b.left.ideas, 3000 - 4);

// Daily cap.
env.NODE_DAILY_IDEAS = "5";
[s, b] = await call("/node/ideas", { term: "crochet", source: "gap", ideas: [
  { title: "Chunky yarn bundle", category: "Making", lo: 15, hi: 30, why: "Soft yarn for quick projects", search: "chunky yarn" },
  { title: "Ergonomic crochet hook set", category: "Making", lo: 10, hi: 25, why: "Comfy grips for long sessions", search: "crochet hooks" }] });
assert.equal(b.saved, 1); assert.equal(b.over_limit, 1);
delete env.NODE_DAILY_IDEAS;
// Fewer than 3 ideas for a gap word leaves it open for the cloud job.
assert.equal(sql.prepare("SELECT filled_day FROM finding_gaps WHERE term = 'crochet'").get().filled_day, "");
assert.equal(aiCalls, 0);
// Old database without migration 0014: still saves.
sql.exec("CREATE TABLE g2 AS SELECT key, term, title, category, lo, hi, why, day FROM gap_ideas; DROP TABLE gap_ideas; ALTER TABLE g2 RENAME TO gap_ideas;");
[s, b] = await call("/node/ideas", { term: "kites", source: "console", ideas: [{ title: "Stunt kite with dual lines", category: "Outdoors", lo: 25, hi: 60, why: "Loops and dives on windy days", search: "dual line stunt kite" }] });
assert.equal(b.saved, 1);
assert.equal(T.nodeTerm("Space and science"), "space and science"); assert.equal(T.nodeTerm("ab"), "");
console.log("node tests pass");
