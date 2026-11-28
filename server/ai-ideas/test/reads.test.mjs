// D1's free daily read limit: the pool snapshot in KV, the daily read meter and guard, and what the site,
// /beta and the Android app get when D1 can't be read at all.
// Run: node server/ai-ideas/test/reads.test.mjs   (Node 22 or newer)
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const T = worker._test;
const sql = new DatabaseSync(":memory:");
for (const f of readdirSync(dir + "/migrations").sort()) sql.exec(readFileSync(dir + "/migrations/" + f, "utf8"));
sql.exec("CREATE TABLE IF NOT EXISTS ai_use (k TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, exp INTEGER NOT NULL)");
const named = args => { const o = {}; args.forEach((v, i) => o["?" + (i + 1)] = v); return o; };
const prep = (q, a) => /\?\d/.test(q) ? [sql.prepare(q), [named(a)]] : [sql.prepare(q), a];
let down = false, poolReads = 0;
const fail = () => { throw new Error("D1_ERROR: Exceeded maximum rows read for today: SQLITE_ERROR (7500)"); };
const stmt = q => { const st = { q, args: [], bind(...a) { st.args = a; return st; },
  async run() { if (down) fail(); const [p, a] = prep(q, st.args); return { meta: { rows_read: 1 }, ...p.run(...a) }; },
  async all() { if (down) fail(); if (/FROM ideas WHERE shown > 0 ORDER BY/.test(q)) poolReads++; const [p, a] = prep(q, st.args); const r = p.all(...a); return { results: r, meta: { rows_read: r.length + 1 } }; },
  async first() { if (down) fail(); const [p, a] = prep(q, st.args); return p.get(...a) ?? null; } }; return st; };
const DB = { prepare: stmt, async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
const store = new Map();
const KV = { async get(k) { return store.get(k) ?? null }, async put(k, v) { store.set(k, v) }, async delete(k) { store.delete(k) } };
const AI = { async run() { return { response: "[]" }; } };
const TOKEN = "x".repeat(40);
const env = { DB, KV, AI, BETA_CODE: "TESTCODE12", ALLOWED_ORIGINS: "https://shopmysticstudio.github.io", APP_ORIGINS: "https://localhost",
  POOL_SNAP_HOURS: "6", NODE_TOKEN: TOKEN, TRIAL_DAILY: "3", BETA_ONLY: "false" };
const call = async (path, body, code = "TESTCODE12", origin = "https://shopmysticstudio.github.io", extra = {}) => {
  const h = { Origin: origin, "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4", ...extra };
  if (code) h["x-beta-code"] = code;
  const later = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: h }), env, { waitUntil(p) { later.push(p); } });
  await Promise.all(later);
  return [r.status, r.status === 204 ? null : await r.json(), r.headers];
};
const day = new Date().toISOString().slice(0, 10);
sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES
 ('beginner telescope','Beginner telescope','Science',100,200,2,3,1,0,'${day}','${day}'),
 ('glow yo yo','Glow yo yo','Other',5,10,1,0,0,0,'${day}','${day}')`);

// First /rank builds the snapshot and keeps it in KV; the next ones don't read the pool again.
let [s, b] = await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
assert.equal(s, 200); assert.ok(b.ideas.some(i => i.title === "Beginner telescope"));
assert.equal(poolReads, 1); assert.ok(store.get("snap:pool:v1"), "snapshot saved in KV");
for (let i = 0; i < 5; i++) await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
[s, b] = await call("/pool", {}); assert.equal(s, 200); assert.ok(b.pool.some(p => p.t === "Glow yo yo")); assert.equal(b.all, undefined, "server-only parts stay home");
[s, b] = await call("/map", {}, "", "https://localhost"); assert.equal(s, 200); assert.ok(b.pool.some(p => p.k === "glow yo yo"));
assert.equal(poolReads, 1, "one pool read for all of them");
// Versions: a phone that has this version gets {same: true}, not the list again.
[s, b] = await call("/pool", {}); const v = b.v; assert.ok(typeof v === "string" && v.length > 4, "version " + v);
[s, b] = await call("/pool", { have: v }); assert.deepEqual(b, { same: true, v });
[s, b] = await call("/pool", { have: "old" }); assert.ok(b.pool.length && b.v === v);
[s, b] = await call("/map", { have: v }, "", "https://localhost"); assert.deepEqual(b, { same: true, v });
[s, b] = await call("/map", { v }, "", "https://localhost"); assert.deepEqual(b, { same: true, v }, "the Android app sends its version as v");
// GET /list: the same list for the pages to ship, with the version as its ETag, from the snapshot only.
const list = async (q, hd) => worker.fetch(new Request("https://w.example/list" + (q || ""), { method: "GET", headers: hd || {} }), env, { waitUntil() {} });
let lr = await list(); assert.equal(lr.status, 200); assert.equal(lr.headers.get("ETag"), '"' + v + '"'); assert.equal(lr.headers.get("Access-Control-Allow-Origin"), "*");
const lb = await lr.json(); assert.equal(lb.v, v); assert.ok(lb.pool.some(p => p.t === "Glow yo yo")); assert.equal(lb.all, undefined); assert.ok(lb.tags);
assert.equal((await list("", { "If-None-Match": '"' + v + '"' })).status, 304);
assert.equal((await list("?have=" + v)).status, 304);
assert.equal((await list("", {}, )).status, 200);
assert.equal((await worker.fetch(new Request("https://w.example/list", { method: "POST", body: "{}" }), env, { waitUntil() {} })).status, 405);
assert.equal(poolReads, 1, "the list never reads D1");
// The same content gives the same version.
assert.equal(T.listHash(T.SNAP.d), v);
// Another isolate (empty memory) picks the snapshot up from KV, not D1.
Object.assign(T.SNAP, { d: null, at: 0, built: 0 });
await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
assert.equal(poolReads, 1);
// An old snapshot is rebuilt once, in the background, and the old one is served meanwhile.
const k = JSON.parse(store.get("snap:pool:v1")); k.at -= 7 * 3600e3; store.set("snap:pool:v1", JSON.stringify(k));
Object.assign(T.SNAP, { d: null, at: 0, built: 0 });
assert.ok(store.get("snap:lock"), "a rebuild holds a lock for 5 minutes"); store.delete("snap:lock");   // the lock's time ran out
[s, b] = await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
assert.equal(s, 200); assert.equal(poolReads, 2);
// Tag work and the laptop work queue come from the snapshot too.
[s, b] = await call("/tagwork", {}); assert.ok(b.items.some(i => i.k === "glow yo yo"));
const node = async (path, body) => { const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: { Authorization: "Bearer " + TOKEN } }), env, { waitUntil() {} }); return [r.status, await r.json()]; };
[s, b] = await node("/node/work", { map: 10 }); assert.equal(s, 200); assert.ok(b.titles.includes("Glow yo yo")); assert.equal(poolReads, 2);

// The meter: rows read add up into ai_use "reads:<day>".
await T.readsToday(env, true);
const total = sql.prepare("SELECT n FROM ai_use WHERE k = ?").get("reads:" + day).n;
assert.ok(total > 5, "reads counted: " + total);
// Past READ_BUDGET: optional work stops, people's rounds don't.
env.READ_BUDGET = "5";
T.RD.at = 0;
[s, b] = await call("/tagwork", {}); assert.deepEqual(b.items, []);
[s, b] = await node("/node/work", {}); assert.equal(s, 503); assert.equal(b.error, "busy"); assert.ok(b.retry > 0);
[s, b] = await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, ""); assert.equal(s, 200); assert.ok(b.ideas.length);
delete env.READ_BUDGET;

// D1 over its daily limit, and no snapshot anywhere: starter ideas, empty map, no error pages.
down = true; store.clear(); Object.assign(T.SNAP, { d: null, at: 0, built: 0, down: 0 }); T.RD.blocked = "";
[s, b] = await call("/rank", { n: 8, ints: ["Puzzles"], budget: "any", age: "toddler" }, "");
assert.equal(s, 200); assert.ok(b.ideas.length >= 3 && b.ideas.every(i => i.seed), "starter ideas " + JSON.stringify(b).slice(0, 400));
[s, b] = await call("/pool", {}); assert.equal(s, 200); assert.ok(b.pool.length > 50 && b.pool.every(p => p.seed));
[s, b] = await call("/map", {}, "", "https://localhost"); assert.equal(s, 200); assert.deepEqual(b, { pool: [], f: {} });
[s, b] = await call("/codes", { store: "amazon" }, ""); assert.equal(s, 200); assert.deepEqual(b.codes, []);
[s, b] = await call("/v", { p: "/app/", e: "view" }, ""); assert.equal(s, 204);
[s, b] = await call("/r", { list: "abc", round: 1 }, ""); assert.equal(s, 204);
[s, b] = await call("/signal", { kept: ["x"] }, ""); assert.equal(s, 204);
[s, b] = await call("/findings", { gaps: [] }); assert.equal(s, 204);
let h;
[s, b, h] = await call("/", { ints: ["Tech"], budget: "50" }, "", "https://shopmysticstudio.github.io", { "x-device-id": "d".repeat(20) });
assert.equal(s, 429); assert.equal(b.error, "ai_busy"); assert.equal(h.get("Access-Control-Allow-Origin"), "https://shopmysticstudio.github.io");
[s, b, h] = await call("/swipe/get", { id: "a".repeat(24) }, "");
assert.equal(s, 503); assert.equal(b.error, "busy"); assert.equal(h.get("Access-Control-Allow-Origin"), "https://shopmysticstudio.github.io");
[s, b] = await call("/tagwork", {}); assert.deepEqual(b.items, []);
assert.equal(T.RD.blocked, day, "the limit error is noticed");
// With a snapshot in KV from before, D1 being down changes nothing for people.
down = false; store.delete("snap:lock"); T.RD.blocked = ""; Object.assign(T.SNAP, { down: 0 }); await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
down = true; Object.assign(T.SNAP, { d: null, at: 0, built: 0 });
[s, b] = await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
assert.equal(s, 200); assert.ok(b.ideas.some(i => i.title === "Beginner telescope"), "saved ideas from the KV snapshot");
console.log("reads tests passed");
