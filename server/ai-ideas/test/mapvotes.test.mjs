// Gift map scores from browsers: saved once 2 browsers agree (Nov 30).
// Run: node server/ai-ideas/test/mapvotes.test.mjs   (Node 22 or newer)
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const sql = new DatabaseSync(":memory:");
for (const f of readdirSync(dir + "/migrations").sort()) sql.exec(readFileSync(dir + "/migrations/" + f, "utf8"));
const named = args => { const o = {}; args.forEach((v, i) => o["?" + (i + 1)] = v); return o; };
const prep = (q, a) => /\?\d/.test(q) ? [sql.prepare(q), [named(a)]] : [sql.prepare(q), a];
const stmt = q => { const st = { q, args: [], bind(...a) { st.args = a; return st; },
  async run() { const [p, a] = prep(q, st.args); return p.run(...a); },
  async all() { const [p, a] = prep(q, st.args); return { results: p.all(...a) }; },
  async first() { const [p, a] = prep(q, st.args); return p.get(...a) ?? null; } }; return st; };
const DB = { prepare: stmt, async batch(list) { for (const s of list) await s.run(); } };
const KV = { async get() { return null }, async put() {} };
let aiCalls = 0;
const AI = { async run() { aiCalls++; return { response: JSON.stringify([
  { title: "Cartoon dog plush", category: "Room", lo: 15, hi: 30, why: "Cuddly pup", search: "dog plush" },
  { title: "Bluey play house", category: "Other", lo: 40, hi: 60, why: "x", search: "x" },
  { title: "Family board game", category: "Gaming", lo: 20, hi: 35, why: "Game night", search: "board game" }]), usage: { neurons: 30 } }; } };
const env = { AI, KV, DB, BETA_CODE: "TESTCODE12", BETA_ONLY: "false", ALLOWED_ORIGINS: "https://shopmysticstudio.github.io" };
const call = async (path, body, code = "TESTCODE12", ip = "1.2.3.4", dev = "") => {
  const h = { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": ip };
  if (code) h["x-beta-code"] = code;
  if (dev) h["x-device-id"] = dev;
  const later = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: h }), env, { waitUntil(p) { later.push(p); } });
  await Promise.all(later);
  return [r.status, r.status === 204 ? null : await r.json()];
};
const day = new Date().toISOString().slice(0, 10);
sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES
 ('glow yo yo','Glow yo yo','Gaming',10,20,2,0,0,0,'${day}','${day}'),
 ('desk fan','Desk fan','Room',20,40,2,0,0,0,'${day}','${day}')`);
const f = (h, extra = {}) => ({ age: [0, 1, 1], hands: h, social: 2, lasting: 2, outdoor: 0, skill: 1, ints: ["Gaming", "Friends and parties"], ...extra });
const got = k => sql.prepare("SELECT f, model FROM idea_factors WHERE key = ?").get(k);
assert.equal((await call("/tagvotes", { votes: [{ k: "Glow yo yo", i: ["Gaming"], f: f(3) }] }, "TESTCODE12", "1.2.3.4", "devAAAAAAAAAAAAAAAA"))[0], 204);
assert.equal(got("glow yo yo"), undefined, "one browser is not enough");
await call("/tagvotes", { votes: [{ k: "glow yo yo", i: ["Gaming"], f: f(4) }] }, "TESTCODE12", "1.2.3.4", "devAAAAAAAAAAAAAAAA");
assert.equal(got("glow yo yo"), undefined, "the same browser again is still one");
await call("/tagvotes", { votes: [{ k: "glow yo yo", i: ["Gaming"], f: f(1) }] }, "TESTCODE12", "5.6.7.8");
assert.equal(got("glow yo yo"), undefined, "votes 3 steps apart don't agree");
await call("/tagvotes", { votes: [{ k: "glow yo yo", i: ["Gaming"], f: f(3, { ints: ["Gaming"] }) }] }, "TESTCODE12", "1.2.3.4", "devBBBBBBBBBBBBBBBB");
const r = got("glow yo yo");
assert.equal(r.model, "phones");
assert.deepEqual(JSON.parse(r.f), { age: [0, 1, 1], hands: 4, social: 2, lasting: 2, outdoor: 0, skill: 1, ints: ["Gaming"] }, "average of the 2 agreeing votes, interests both picked");
// Bad votes are dropped.
for (const bad of [{ age: [0, 0, 0], hands: 1, social: 1, lasting: 1, outdoor: 1, skill: 1 }, { age: [1, 0, 0], hands: 9, social: 1, lasting: 1, outdoor: 1, skill: 1 }, "x"])
  for (const ip of ["9.9.9.1", "9.9.9.2"]) await call("/tagvotes", { votes: [{ k: "desk fan", f: bad }] }, "TESTCODE12", ip);
assert.equal(got("desk fan"), undefined);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM map_votes WHERE key = 'not an idea'").get().n, 0);
await call("/tagvotes", { votes: [{ k: "Not an idea", f: f(2) }] }, "TESTCODE12", "9.9.9.3");
assert.equal(sql.prepare("SELECT COUNT(*) n FROM map_votes WHERE key = 'not an idea'").get().n, 0, "votes for unknown ideas are dropped");
// Scored ideas leave the work list.
const [s, b] = await call("/tagwork", {});
assert.ok(!b.items.some(i => i.k === "glow yo yo"));
console.log("mapvotes ok");
