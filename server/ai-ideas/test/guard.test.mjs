// Hard daily stops under the Workers Paid monthly amounts: the AI guard (stays inside the free
// 10,000 neurons a day, priced high), and the D1, KV and request stops.
// Run: node server/ai-ideas/test/guard.test.mjs   (Node 22 or newer)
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
const stmt = q => { const st = { q, args: [], bind(...a) { st.args = a; return st; },
  async run() { const [p, a] = prep(q, st.args); const r = p.run(...a); return { meta: { rows_read: 1, rows_written: Number(r.changes) || 0 } }; },
  async all() { const [p, a] = prep(q, st.args); const r = p.all(...a); return { results: r, meta: { rows_read: r.length + 1 } }; },
  async first() { const [p, a] = prep(q, st.args); return p.get(...a) ?? null; } }; return st; };
const DB = { prepare: stmt, async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
const store = new Map();
const KV = { async get(k) { return store.get(k) ?? null }, async put(k, v) { store.set(k, v) }, async delete(k) { store.delete(k) } };
let aiCalls = 0;
const AI = { async run() { aiCalls++; return { response: JSON.stringify([{ title: "Cozy throw blanket " + aiCalls, category: "Room", lo: 20, hi: 40, why: "Warm nights in", search: "throw blanket" }]) }; } };
const env = { DB, KV, AI, AI_PAID_MONTHLY: "0", APP_ORIGINS: "https://localhost", BETA_ONLY: "false", BETA_CODE: "TESTCODE12", BETA_ROUNDS: "500", BACKUP_MODEL: "off", ALLOWED_ORIGINS: "https://shopmysticstudio.github.io" };
const call = async (path, body) => {
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: {
    Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4", "x-beta-code": "TESTCODE12", "x-device-id": "deviceGUARD000000001" } }), env, { waitUntil() {} });
  return [r.status, await r.json().catch(() => null), r];
};
const day = new Date().toISOString().slice(0, 10);
const get = k => (sql.prepare("SELECT n FROM ai_use WHERE k = ?").get(k) || {}).n || 0;

// The guess is high: a big-model round with 1,200 output tokens is at least 246 neurons from the output alone.
const g70 = T.aiGuess("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "user", content: "x".repeat(3000) }], max_tokens: 1200 });
assert.ok(g70 >= 246 + 26 && g70 < 320, "70B guess " + g70);
assert.ok(T.aiGuess("@cf/meta/llama-3.1-8b-instruct-fp8-fast", { messages: [], max_tokens: 900 }) >= 31);
assert.ok(T.aiGuess("@cf/some/new-model", { messages: [], max_tokens: 1000 }) >= 204, "an unknown model is priced like the big one");
assert.ok(T.aiGuess("@cf/meta/llama-4-scout-17b-16e-instruct", { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:" + "A".repeat(200000) } }] }], max_tokens: 900 }) < 200, "a photo counts as 2,000 tokens, not its bytes");

// A day's first guard starts from the calls already made today, priced high.
sql.exec(`INSERT INTO ai_use (k, n, exp) VALUES ('calls:${day}:ideas:llama-3.3-70b-instruct-fp8-fast', 20, 9999999999), ('calls:${day}:ideas:llama-3.1-8b-instruct-fp8-fast', 10, 9999999999)`);
assert.equal(await T.aiReserve(env, 100), "free");
assert.equal(get("aiguard:" + day), 20 * 300 + 10 * 45 + 100);
// Rounds go on until the next one would pass 9,000, then AI answers like Cloudflare's out-of-allocation.
let s, b, n = 0;
for (; n < 40; n++) { [s, b] = await call("/", { n: 5, ints: ["Reading"], age: "adult" }); if (s !== 200) break; }
assert.equal(s, 429); assert.equal(b.error, "ai_unavailable");
assert.ok(n >= 8 && n <= 12, "rounds before the stop: " + n);
const callsAtStop = aiCalls;
assert.ok(get("aiguard:" + day) <= 9000, "never past the stop: " + get("aiguard:" + day));
[s] = await call("/", { n: 5, ints: ["Reading"], age: "adult" }); assert.equal(s, 429); assert.equal(aiCalls, callsAtStop, "no AI call once stopped");
// The nightly jobs see the guarded total and make no call.
assert.ok((await T.aiLeft(env)) < 0);
// A higher stop set in the dashboard is respected; a guess bigger than the whole stop never runs.
assert.equal(await T.aiReserve({ ...env, AI_DAILY_STOP: "50" }, 60), false);

// Paid AI: past the free part, live rounds and photos use the month's paid pot, the rest don't.
const month = day.slice(0, 7), penv = { ...env, AI_PAID_MONTHLY: "1000" };
sql.exec(`UPDATE ai_use SET n = 10695 WHERE k = 'aiguard:${day}'`);
T.AIP.seeded = false; sql.exec(`DELETE FROM ai_use WHERE k LIKE 'aipaid:%'`);
assert.equal(await T.aiReserve(penv, 100, false), false, "nightly and map jobs stay free only");
assert.equal(await T.aiReserve(penv, 100, true), false, "the pot starts from the month's guessed overflow (1,695 > 1,000)");
assert.equal(get("aipaid:" + month), 1695);
sql.exec(`UPDATE ai_use SET n = 0 WHERE k = 'aipaid:${month}'`);
// Today's slice is the pot left at the start of the day over the days left in the month (today included).
const L = T.daysLeft(day);
assert.equal(T.daysLeft("2026-12-15"), 17); assert.equal(T.daysLeft("2026-12-31"), 1); assert.equal(T.daysLeft("2028-02-01"), 29);
const slEnv = { ...env, AI_PAID_MONTHLY: String(600 * L + 300) };   // a slice between 600 and 1,200
assert.equal(await T.aiReserve(slEnv, 600, true), "paid");
assert.equal(await T.aiReserve(slEnv, 600, true), false, "never past today's slice");
assert.equal(get("aipaid:" + month), 600); assert.equal(get("aipaidday:" + day), 600, "today's paid guesses");
// The month's pot stays the hard ceiling: with the slice wide open, never past the pot.
sql.exec(`UPDATE ai_use SET n = 0 WHERE k = 'aipaidday:${day}'`); sql.exec(`UPDATE ai_use SET n = 0 WHERE k = 'aipaid:${month}'`);
assert.equal(await T.aiReserve(penv, 600, true), L === 1 ? "paid" : false, "a 1,000 pot spread over " + L + " days");
sql.exec(`UPDATE ai_use SET n = 600 WHERE k = 'aipaid:${month}'`); sql.exec(`UPDATE ai_use SET n = 600 WHERE k = 'aipaidday:${day}'`);
// Earlier days' spending shrinks today's slice: 600 * L + 300 with 600 used before today leaves (600 * L - 300) / L.
sql.exec(`UPDATE ai_use SET n = 0 WHERE k = 'aipaidday:${day}'`);
assert.equal(await T.aiReserve(slEnv, 600, true), false, "600 spent on earlier days leaves less than 600 today");
assert.equal(await T.aiReserve(slEnv, 500, true), L >= 3 ? "paid" : false, "500 fits ((600 * L - 300) / L >= 500 for L >= 3)");
sql.exec(`UPDATE ai_use SET n = 600 WHERE k = 'aipaid:${month}'`); sql.exec(`UPDATE ai_use SET n = 600 WHERE k = 'aipaidday:${day}'`);
assert.equal(await T.aiReserve({ ...penv, AI_PAID_MONTHLY: "0" }, 10, true), false, "0 turns paid AI off");
[s, b] = await worker.fetch(new Request("https://w.example/", { method: "POST", body: JSON.stringify({ n: 5, ints: ["Reading"], age: "adult" }), headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4", "x-beta-code": "TESTCODE12", "x-device-id": "deviceGUARD000000001" } }), { ...env, AI_PAID_MONTHLY: "90000" }, { waitUntil() {} }).then(async r => [r.status, await r.json()]);
assert.equal(s, 200, "a round runs on paid AI " + JSON.stringify(b).slice(0, 200)); assert.ok(get("aipaid:" + month) > 600);
assert.equal(await T.aiPaidUsed(env), get("aipaid:" + month));
assert.equal(get("aiguard:" + day), 10695, "paid AI doesn't touch the free count");
assert.ok((await T.aiLeft(env)) < 0, "nightly jobs still see no free room");
sql.exec(`UPDATE ai_use SET n = 9000 WHERE k = 'aiguard:${day}'`);

// D1 writes past the daily stop: queries fail like D1's own limit, and the site still answers.
await T.readsToday(env, true);
T.USE.pend.writes = 0;
const stopEnv = { ...env, D1_WRITES_STOP: "5" };
T.USE.total.writes = 6;
const r1 = await worker.fetch(new Request("https://w.example/rank", { method: "POST", body: JSON.stringify({ n: 8, ints: ["Puzzles"], budget: "any", age: "toddler" }), headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4" } }), stopEnv, { waitUntil() {} });
const j1 = await r1.json(); assert.equal(r1.status, 200, JSON.stringify(j1)); assert.ok(j1.ideas.length >= 3, "starter ideas past the write stop " + JSON.stringify(j1).slice(0, 300));
assert.equal(T.overStop(stopEnv), "writes");
assert.equal(T.RD.blocked, day);
T.USE.total.writes = 0; T.RD.blocked = "";

// KV and requests past their stops: a clean busy with CORS, nothing else runs.
for (const [kind, name] of [["kvr", "KV_READS_STOP"], ["kvw", "KV_WRITES_STOP"], ["reqs", "REQUESTS_STOP"]]) {
  T.USE.total[kind] = 1000;
  const before = aiCalls;
  const r = await worker.fetch(new Request("https://w.example/", { method: "POST", body: JSON.stringify({ n: 5 }), headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4", "x-beta-code": "TESTCODE12" } }), { ...env, [name]: "10" }, { waitUntil() {} });
  assert.equal(r.status, 429, kind); assert.equal((await r.json()).error, "ai_busy"); assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://shopmysticstudio.github.io");
  assert.equal(aiCalls, before);
  T.USE.total[kind] = 0;
}
// Past a soft stop (under the hard one, 2x unless set) only the optional routes close; core routes keep going.
const post = (path, body, e, method = "POST") => worker.fetch(new Request("https://w.example" + path, { method, body: method === "POST" ? JSON.stringify(body) : undefined, headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4" } }), e, { waitUntil() {} });
for (const [kind, name] of [["reqs", "REQUESTS_STOP"], ["kvw", "KV_WRITES_STOP"], ["kvr", "KV_READS_STOP"]]) {
  const softEnv = { ...env, [name]: "100" };
  T.USE.total[kind] = 150;
  assert.equal(T.overSoft(softEnv), kind); assert.equal(T.overHard(softEnv), "");
  let r = await post("/rank", { n: 4, ints: ["Puzzles"], budget: "any", age: "toddler" }, softEnv);
  assert.equal(r.status, 200, kind + " /rank stays open past the soft stop");
  assert.equal((await post("/v", { p: "/", e: "view" }, softEnv)).status, 204, kind + " /v stays open");
  r = await post("/codes", { store: "amazon" }, softEnv); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { codes: [] }, kind + " codes closed");
  r = await post("/swipe/get", { id: "a".repeat(24) }, softEnv); assert.equal(r.status, 503, kind + " swipes closed");
  r = await post("/signal", { kept: ["x"] }, softEnv); assert.equal(r.status, 503, kind + " signal closed");
  r = await post("/reward", { level: 1 }, softEnv); assert.equal(r.status, 503, kind + " rewards closed");
  // Past the hard stop (2x) the core routes close too; a set hard stop is used as is.
  T.USE.total[kind] = 200;
  assert.equal(T.overHard(softEnv), kind);
  r = await post("/rank", { n: 4, ints: ["Puzzles"], budget: "any", age: "toddler" }, softEnv); assert.equal(r.status, 503, kind + " hard stop");
  assert.equal(T.overHard({ ...softEnv, [{ reqs: "REQUESTS_HARD_STOP", kvw: "KV_WRITES_HARD_STOP", kvr: "KV_READS_HARD_STOP" }[kind]]: "500" }), "");
  T.USE.total[kind] = 0;
}
// CORS preflights aren't counted as requests.
{ const p0 = T.USE.pend.reqs; await post("/rank", null, env, "OPTIONS"); assert.equal(T.USE.pend.reqs, p0, "OPTIONS not counted"); await post("/rank", { n: 2 }, env); assert.equal(T.USE.pend.reqs, p0 + 1); }
// The pool snapshot is read from and written to KV, and those are counted too.
T.AIG.seeded = false; sql.exec(`DELETE FROM ai_use WHERE k LIKE 'aiguard:%'`); sql.exec(`DELETE FROM ai_use WHERE k LIKE 'calls:%'`);
const kv0 = T.USE.pend.kvr + T.USE.total.kvr;
Object.assign(T.SNAP, { d: null, at: 0, built: 0, down: 0 });
await worker.fetch(new Request("https://w.example/rank", { method: "POST", body: JSON.stringify({ n: 5, ints: ["Reading"], budget: "any", age: "adult" }), headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "9.9.9.9" } }), { ...env, POOL_SNAP_HOURS: "6" }, { waitUntil() {} });
assert.ok(T.USE.pend.kvr + T.USE.total.kvr > kv0, "KV reads counted");
// Requests and KV calls are counted into ai_use.
await T.readsToday(env, true);
assert.ok(get("reqs:" + day) > 10, "requests counted " + get("reqs:" + day));
assert.ok(get("writes:" + day) > 0, "writes " + get("writes:" + day));
// The nightly job does nothing past a stop.
T.USE.total.reqs = 1e9;
aiCalls = 0; await worker.scheduled({}, { ...env, REQUESTS_STOP: "10" }, { waitUntil(p) { return p; } });
assert.equal(aiCalls, 0);
T.USE.total.reqs = 0;

// "Help improve Wishwell" from the Android app: no beta code or device id, no daily cap per phone.
for (let i = 0; i < 40; i++) { const sfx = i ? " " + i : ""; sql.exec(`INSERT OR IGNORE INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES ('zz test lamp${sfx}', 'Zz test lamp${sfx}', 'Room', 20, 40, 3, 1, 0, 0, '${day}', '${day}')`); }
Object.assign(T.SNAP, { d: null, at: 0, built: 0, down: 0 });
const app = async (path, body, ip = "8.8.8.8", e = env) => { const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: { Origin: "https://localhost", "content-type": "application/json", "CF-Connecting-IP": ip } }), e, { waitUntil() {} }); return [r.status, r.status === 204 ? null : await r.json().catch(() => null), r]; };
let [as, ab, ar] = await app("/tagwork", {});
assert.equal(as, 200); assert.ok(ab.items.length && ab.items.every(i => i.k && i.t && i.c), JSON.stringify(ab)); assert.equal(ar.headers.get("Access-Control-Allow-Origin"), "https://localhost");
assert.ok(ab.items.length <= 30); assert.equal(ab.wait, 0);
[as, ab] = await app("/tagwork", { n: 500 }); assert.ok(ab.items.length > 12 && ab.items.length <= 30, "up to 30 a call " + ab.items.length);
[as, ab] = await app("/tagwork", { n: 5 }); assert.ok(ab.items.length <= 5);
for (let i = 0; i < 10; i++) { [as, ab] = await app("/tagwork", { n: 5 }); assert.equal(as, 200); } assert.ok(ab.items.length, "no daily cap per network");
const pre = await worker.fetch(new Request("https://w.example/tagvotes", { method: "OPTIONS", headers: { Origin: "https://localhost" } }), env, { waitUntil() {} });
assert.equal(pre.status, 204);
const thirty = Array.from({ length: 35 }, (_, i) => ({ k: "zz test lamp " + (i + 1), i: ["Space and science"] }));
[as] = await app("/tagvotes", { votes: [{ k: "zz test lamp", i: ["Space and science", "Not an interest"] }, ...thirty] }); assert.equal(as, 204);
assert.equal(sql.prepare("SELECT n FROM tag_votes WHERE key = 'zz test lamp' AND value = 'Space and science'").get().n, 1);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM tag_votes WHERE value = 'Not an interest'").get().n, 0);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM tag_subs WHERE key LIKE 'zz test lamp%'").get().n, 30, "up to 30 votes a batch");
// The same network voting again on an idea doesn't count twice, and isn't handed it again.
for (let i = 0; i < 3; i++) { [as] = await app("/tagvotes", { votes: [{ k: "zz test lamp", i: ["Space and science"] }] }); assert.equal(as, 204); }
assert.equal(sql.prepare("SELECT n FROM tag_votes WHERE key = 'zz test lamp' AND value = 'Space and science'").get().n, 1);
assert.deepEqual(await T.agreedVotes(env.DB), {}, "one network can't make a tag count");
const done = new Set(sql.prepare("SELECT key FROM tag_voters").all().map(r => r.key));
[as, ab] = await app("/tagwork", { n: 30 }); assert.ok(!ab.items.some(i => done.has(i.k)), "a network isn't handed ideas it sorted");
await app("/tagvotes", { votes: ab.items.map(i => ({ k: i.k, i: ["Space and science"] })) });
for (let i = 0; i < 20; i++) { [as, ab] = await app("/tagwork", { n: 30 }); if (!ab.items.length) break; await app("/tagvotes", { votes: ab.items.map(i => ({ k: i.k, i: ["Space and science"] })) }); }
assert.deepEqual(ab.items, [], "a network runs out of work"); assert.ok(ab.wait >= 3600, "and is told to wait " + ab.wait);
// A second network agreeing makes it count.
[as] = await app("/tagvotes", { votes: [{ k: "zz test lamp", i: ["Space and science"] }] }, "9.9.9.1"); assert.equal(as, 204);
assert.deepEqual((await T.agreedVotes(env.DB))["zz test lamp"], ["Space and science"]);
// Sorting stops for the day once it would eat into the app's share of the daily stops.
T.USE.total.writes = 250000;
[as, ab] = await app("/tagwork", {}, "6.6.6.1"); assert.deepEqual(ab.items, []); assert.equal(ab.wait, 3600);
[as, ab] = await app("/tagvotes", { votes: [{ k: "zz test lamp 2", i: ["Space and science"] }] }, "6.6.6.1"); assert.equal(as, 429);
T.USE.total.writes = 0; T.USE.total.reqs = 80000;
[as, ab] = await app("/tagwork", {}, "6.6.6.1"); assert.deepEqual(ab.items, []);
T.USE.total.reqs = 0;
// The per-minute limiter.
[as, ab] = await app("/tagwork", {}, "6.6.6.1", { ...env, TAGAPP: { async limit() { return { success: false }; } } }); assert.equal(as, 429); assert.equal(ab.wait, 60);
// Other beta-only routes stay closed to the app.
[as] = await app("/findings", { gaps: ["x"] }); assert.equal(as, 403);
[as] = await app("/pool", {}); assert.equal(as, 403);
// "off" closes it.
[as, ab] = await app("/tagwork", {}, "7.7.7.7", { ...env, APP_TAGGING: "off" }); assert.deepEqual(ab.items, []);
const voters = sql.prepare("SELECT COUNT(*) n FROM tag_voters").get().n;
[as] = await app("/tagvotes", { votes: [{ k: "zz test lamp 3", i: ["Space and science"] }] }, "7.7.7.7", { ...env, APP_TAGGING: "off" }); assert.equal(as, 204);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM tag_voters").get().n, voters, "off writes nothing new");

// Counts are written after each request (within a minute), not only every few minutes.
await T.readsToday(env, true);
const r0 = get("reqs:" + day); T.RD.at = Date.now() - 61e3;
const waits = [];
await worker.fetch(new Request("https://w.example/rank", { method: "POST", body: JSON.stringify({ n: 3, ints: ["Reading"], budget: "any", age: "adult" }), headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "9.9.9.9" } }), env, { waitUntil(p) { waits.push(p); } });
await Promise.all(waits);
assert.equal(get("reqs:" + day), r0 + 1, "the request reached ai_use right after it");

// Failed AI calls record Cloudflare's error code.
const failAI = { async run() { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); } };
T.AIG.seeded = false; sql.exec(`DELETE FROM ai_use WHERE k LIKE 'aiguard:%' OR k LIKE 'calls:%'`);
await call("/", { n: 5, ints: ["Reading"], age: "adult" }).catch(() => {});
const e2 = { ...env, AI: failAI };
await worker.fetch(new Request("https://w.example/", { method: "POST", body: JSON.stringify({ n: 5, ints: ["Reading"], age: "adult" }), headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": "1.2.3.4", "x-beta-code": "TESTCODE12", "x-device-id": "deviceGUARD000000001" } }), e2, { waitUntil() {} });
assert.ok(sql.prepare("SELECT n FROM ai_use WHERE k LIKE 'err:%:4006'").get(), "error code logged");
console.log("guard tests passed");
