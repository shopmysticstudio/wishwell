// Launch fixes (Dec 15, 2026): /log's own write share and per-network cap, the daily paid AI slice, gift map
// voters from the app, Holiday Pass limits in D1, and the page counter's new events and utm source.
// Run: node server/ai-ideas/test/launch.test.mjs   (Node 22 or newer)
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const T = worker._test;
const sql = new DatabaseSync(":memory:");
for (const f of readdirSync(dir + "/migrations").sort()) sql.exec(readFileSync(dir + "/migrations/" + f, "utf8"));
sql.exec("CREATE TABLE IF NOT EXISTS ai_use (k TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, exp INTEGER NOT NULL)");
const named = args => { const o = {}; args.forEach((v, i) => o["?" + (i + 1)] = v); return o; };
const prep = (q, a) => /\?\d/.test(q) ? [sql.prepare(q), [named(a)]] : [sql.prepare(q), a];
const stmt = q => { const st = { q, args: [], bind(...a) { st.args = a; return st; },
  async run() { const [p, a] = prep(q, st.args); const r = p.run(...a); return { meta: { rows_read: 1, rows_written: Number(r.changes) || 0, changes: Number(r.changes) || 0 } }; },
  async all() { const [p, a] = prep(q, st.args); const r = p.all(...a); return { results: r, meta: { rows_read: r.length + 1 } }; },
  async first() { const [p, a] = prep(q, st.args); return p.get(...a) ?? null; } }; return st; };
const DB = { prepare: stmt, async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
const store = new Map();
const KV = { async get(k) { return store.get(k) ?? null }, async put(k, v) { store.set(k, v) }, async delete(k) { store.delete(k) } };
let aiCalls = 0;
const AI = { async run() { aiCalls++; return { response: JSON.stringify([{ title: "Cozy throw blanket " + aiCalls, category: "Room", lo: 20, hi: 40, why: "Warm nights in", search: "throw blanket" }]) }; } };
const WEB = "https://shopmysticstudio.github.io", APP = "https://localhost";
const env = { DB, KV, AI, BETA_ONLY: "false", BACKUP_MODEL: "off", ALLOWED_ORIGINS: WEB, APP_ORIGINS: APP, AI_PAID_MONTHLY: "0", TRIAL_DAILY: "6" };
const call = async (path, body, { origin = WEB, ip = "1.2.3.4", headers = {}, e = env } = {}) => {
  const later = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: { Origin: origin, "content-type": "application/json", "CF-Connecting-IP": ip, ...headers } }), e, { waitUntil(p) { later.push(p); } });
  await Promise.all(later);
  return [r.status, r.status === 204 || r.status === 202 ? null : await r.json().catch(() => null), r];
};
const day = new Date().toISOString().slice(0, 10);
const get = k => (sql.prepare("SELECT n FROM ai_use WHERE k = ?").get(k) || {}).n || 0;
const count = (t, w = "1") => sql.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${w}`).get().n;
await T.readsToday(env, true);

/* ---------- 3. /log: its own share of the day's D1 writes, and a cap per network ---------- */
const lid = i => (i.toString(16) + "a".repeat(32)).slice(0, 32);
const logBody = i => ({ lid: lid(i), r: 1, s: "web", src: "mixed", ctx: { fw: "me" }, ideas: Array.from({ length: 8 }, (_, p) => ({ p, t: "Idea number " + p, c: "Room", src: "ai" })) });
let [s] = await call("/r", logBody(1));
assert.equal(s, 204); assert.equal(count("rounds"), 1); assert.equal(count("round_ideas"), 8);
// Past LOG_WRITES_SHARE of the day's writes: 202 and nothing written; AI counters are untouched.
T.USE.total.writes = 500000;
[s] = await call("/r", logBody(2)); assert.equal(s, 202); assert.equal(count("rounds"), 1, "nothing written past the log share");
[s] = await call("/r", logBody(3), { e: { ...env, LOG_WRITES_SHARE: "600000" } }); assert.equal(s, 204, "a higher share lets it through");
T.USE.total.writes = 0;
// One network may log LOG_NET_DAILY calls a day; others are not affected.
const capEnv = { ...env, LOG_NET_DAILY: "2" };
[s] = await call("/r", logBody(4), { ip: "7.7.7.7", e: capEnv }); assert.equal(s, 204);
[s] = await call("/r", logBody(5), { ip: "7.7.7.7", e: capEnv }); assert.equal(s, 204);
[s] = await call("/r", logBody(6), { ip: "7.7.7.7", e: capEnv }); assert.equal(s, 202, "third call from the network is skipped");
assert.equal(count("rounds", `list_id = '${lid(6)}'`), 0);
[s] = await call("/r", logBody(7), { ip: "8.8.8.8", e: capEnv }); assert.equal(s, 204, "another network still logs");
assert.ok(!sql.prepare("SELECT k FROM ai_use WHERE k LIKE 'lognet:%'").all().some(r => /7\.7\.7\.7/.test(r.k)), "only a hash of the network");
// Junk bodies don't use the network's allowance.
[s] = await call("/r", { lid: "nope" }, { ip: "9.9.9.9", e: capEnv }); assert.equal(s, 204);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM ai_use WHERE k LIKE 'lognet:%'").get().n, 3);

/* ---------- 4. Per-network free rounds (TRIAL_NET_DAILY 8 in wrangler.toml) and the daily paid AI slice ---------- */
const toml = readFileSync(dir + "/wrangler.toml", "utf8");
const tv = name => (toml.match(new RegExp("^" + name + ' = "([^"]*)"', "m")) || [])[1];
assert.equal(tv("TRIAL_NET_DAILY"), "8"); assert.equal(tv("AI_PAID_MONTHLY"), "450000"); assert.equal(tv("TRIAL_GLOBAL_DAILY"), "100");
const netEnv = { ...env, TRIAL_NET_DAILY: tv("TRIAL_NET_DAILY"), AI_DAILY_STOP: "1000000" };
const dev = i => ("deviceNET" + i + "x".repeat(20)).slice(0, 20);
for (let i = 0; i < 8; i++) { [s] = await call("/", { n: 1 }, { ip: "20.0.0.1", headers: { "x-device-id": dev(i) }, e: netEnv }); assert.equal(s, 200, "round " + i); }
let b;
[s, b] = await call("/", { n: 1 }, { ip: "20.0.0.1", headers: { "x-device-id": dev(9) }, e: netEnv });
assert.equal(s, 402); assert.equal(b.limit, "day", "the 9th free round on one network is refused");
// Paid AI: once the free part is used, a day may spend only its slice of what is left of the month's pot.
const month = day.slice(0, 7), L = T.daysLeft(day);
sql.exec(`INSERT OR REPLACE INTO ai_use (k, n, exp) VALUES ('aiguard:${day}', 9000, 9999999999), ('aipaid:${month}', 0, 9999999999), ('aipaidday:${day}', 0, 9999999999)`);
T.AIG.seeded = false; T.AIP.seeded = false;
const payEnv = { ...env, AI_PAID_MONTHLY: "450000" };
[s] = await call("/", { n: 1 }, { ip: "21.0.0.1", headers: { "x-device-id": dev(20) }, e: payEnv });
assert.equal(s, 200); const g = get("aipaidday:" + day); assert.ok(g > 50 && g === get("aipaid:" + month), "one round's guess " + g);
// A pot that leaves room for 2.5 rounds today.
sql.exec(`UPDATE ai_use SET n = 0 WHERE k IN ('aipaid:${month}', 'aipaidday:${day}')`);
const slice = { ...env, AI_PAID_MONTHLY: String(Math.floor(L * 2.5 * g)) };
for (let i = 0; i < 2; i++) { [s] = await call("/", { n: 1 }, { ip: "21.0.0.2", headers: { "x-device-id": dev(21 + i) }, e: slice }); assert.equal(s, 200, "paid round " + i); }
const before = aiCalls;
[s, b] = await call("/", { n: 1 }, { ip: "21.0.0.2", headers: { "x-device-id": dev(23) }, e: slice });
assert.equal(s, 429); assert.equal(b.error, "ai_unavailable", "past today's slice"); assert.equal(aiCalls, before, "no AI call");
assert.equal(get("aipaidday:" + day), 2 * g); assert.ok(get("aipaid:" + month) <= Math.floor(L * 2.5 * g));

/* ---------- 6. Seeds from the round log: only known titles or ones kept widely; links and swear words never go out ---------- */
{
  const R = (lidv, d, title, out = "kept", src = "ai") => { sql.exec(`INSERT OR IGNORE INTO rounds (list_id, round, day, hour, surface, source, age, budget) VALUES ('${lidv}', 1, '${d}', 1, 'web', 'mixed', 'teen', '75')`);
    sql.exec(`INSERT INTO round_ideas (list_id, round, pos, idea_key, title, category, src, outcome) VALUES ('${lidv}', 1, (SELECT COUNT(*) FROM round_ideas WHERE list_id = '${lidv}'), '${T.ideaKey(title)}', '${title}', 'Room', '${src}', '${out}')`); };
  sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES ('galaxy projector', 'Galaxy projector', 'Room', 20, 40, 1, 0, 0, 0, '${day}', '${day}')`);
  R("s1", "2026-12-01", "Galaxy projector");                       // in the pool: a seed after one keep
  R("s1", "2026-12-01", "Buy my mixtape");                         // unknown, kept once: not a seed
  for (let i = 0; i < 5; i++) R("s2", "2026-12-01", "Buy my mixtape");   // one list many times: still not
  R("s3", "2026-12-01", "Lava lamp"); R("s4", "2026-12-01", "Lava lamp"); R("s5", "2026-12-02", "Lava lamp");   // 3 lists, 2 days
  R("s6", "2026-12-01", "Snow globe"); R("s7", "2026-12-01", "Snow globe"); R("s8", "2026-12-01", "Snow globe"); // 3 lists, 1 day: not yet
  R("s9", "2026-12-01", "High-contrast board book set", "kept", "seed");   // a starter idea
  for (const l of ["sa", "sb", "sc"]) R(l, l === "sa" ? "2026-12-01" : "2026-12-03", "Get gifts at scam.com"); // widely kept, but a link
  const [, pb] = await call("/pool", {}, { headers: { "x-beta-code": "TESTCODE12" }, e: { ...env, BETA_CODE: "TESTCODE12" } });
  const seedTitles = new Set(Object.values(pb.seeds).flat().map(x => x[0]));
  assert.ok(seedTitles.has("Galaxy projector") && seedTitles.has("Lava lamp") && seedTitles.has("High-contrast board book set"), [...seedTitles].join(", "));
  for (const t of ["Buy my mixtape", "Snow globe", "Get gifts at scam.com"]) assert.ok(!seedTitles.has(t), t);
  // Shown stats count lists, not rows: one list keeping an idea 5 times is not a proven keeper.
  for (let i = 0; i < 5; i++) R("p1", "2026-12-01", "Bubble machine");
  R("p2", "2026-12-01", "Bubble machine", "none"); R("p3", "2026-12-01", "Bubble machine", "none");
  let st = await T.shownStats(env.DB); assert.equal(st.proven["bubble machine"], undefined);
  R("p4", "2026-12-02", "Bubble machine");
  st = await T.shownStats(env.DB); assert.equal(st.proven["bubble machine"], 0.5, "kept in 2 of 4 lists");
}

/* ---------- 7. Gift map votes from the app: the voter is the network, whatever device ids come ---------- */
{
  sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES ('kite kit', 'Kite kit', 'Outdoors', 20, 40, 1, 0, 0, 0, '${day}', '${day}')`);
  const f = { age: [0, 1, 1], hands: 3, social: 2, lasting: 2, outdoor: 4, skill: 1, ints: ["Outdoors"] };
  const vote = (ip, devId) => call("/tagvotes", { votes: [{ k: "kite kit", i: ["Outdoors"], f }] }, { origin: APP, ip, headers: { "x-device-id": devId } });
  for (const d of ["deviceFAKE0000000001", "deviceFAKE0000000002", "deviceFAKE0000000003"]) { [s] = await vote("30.0.0.1", d); assert.equal(s, 204); }
  assert.equal(count("map_votes", "key = 'kite kit'"), 1, "one network, one voter");
  assert.equal(count("idea_factors", "key = 'kite kit'"), 0, "made-up device ids can't agree with themselves");
  [s] = await vote("30.0.0.2", "deviceFAKE0000000001");
  assert.equal(count("idea_factors", "key = 'kite kit' AND model = 'phones'"), 1, "a second network agrees");
}

/* ---------- 8. Holiday Pass: devices and round counts in D1, all-or-nothing ---------- */
{
  const SALES = { "PASSKEY1-AAAA-BBBB-CCCC": "a@example.com", "PASSKEY2-AAAA-BBBB-CCCC": "b@example.com", "PASSKEY3-AAAA-BBBB-CCCC": "c@example.com", "PASSKEY4-AAAA-BBBB-CCCC": "d@example.com" };
  globalThis.fetch = async (url, init) => { const k = new URLSearchParams(init.body).get("license_key"); return new Response(JSON.stringify(SALES[k] ? { success: true, purchase: { email: SALES[k] } } : { success: false })); };
  const penv = { ...env, GUMROAD_PRODUCT_ID: "P", PASS_DAILY: "3", PASS_WEEKLY: "5", PASS_DEVICES: "3", AI_DAILY_STOP: "1000000", PASS_BAD_TRIES: "1000" };
  const H = (key, devId) => ({ "x-pass-key": key, "x-pass-email": SALES[key], "x-device-id": devId });
  const verify = (key, devId) => call("/verify", { license_key: key, email: SALES[key] }, { headers: { "x-device-id": devId }, e: penv });
  const round = (key, devId, e = penv) => call("/", { n: 1 }, { origin: APP, ip: "40.0.0.1", headers: H(key, devId), e });
  const sha = t => createHash("sha256").update(t).digest("hex");
  const kid = key => sha("wishwell-license:" + key), dh = d => sha("wishwell-dev:" + d).slice(0, 24);
  const D = i => ("devicePASSD1" + i + "0".repeat(20)).slice(0, 20);
  // Devices: 3 per key; parallel new devices can't both take the last place.
  assert.equal((await verify("PASSKEY1-AAAA-BBBB-CCCC", D(1)))[1].valid, true);
  assert.equal((await verify("PASSKEY1-AAAA-BBBB-CCCC", D(2)))[1].valid, true);
  const both = await Promise.all([verify("PASSKEY1-AAAA-BBBB-CCCC", D(3)), verify("PASSKEY1-AAAA-BBBB-CCCC", D(4))]);
  assert.equal(both.filter(x => x[1].valid).length, 1, "only one of two new devices gets the 3rd place");
  assert.equal(count("pass_devices", `key_hash = '${kid("PASSKEY1-AAAA-BBBB-CCCC")}'`), 3);
  assert.equal((await verify("PASSKEY1-AAAA-BBBB-CCCC", D(1)))[1].valid, true, "a device on the list still works");
  assert.deepEqual((await verify("PASSKEY1-AAAA-BBBB-CCCC", D(5)))[1], { valid: false, reason: "device_limit" });
  assert.ok(!store.has("passdev:" + kid("PASSKEY1-AAAA-BBBB-CCCC")), "nothing written to KV");
  // A key's KV list from before comes over once, on its first check.
  store.set("passdev:" + kid("PASSKEY2-AAAA-BBBB-CCCC"), JSON.stringify([dh(D(6)), dh(D(7))]));
  assert.equal((await verify("PASSKEY2-AAAA-BBBB-CCCC", D(8)))[1].valid, true);
  assert.equal(count("pass_devices", `key_hash = '${kid("PASSKEY2-AAAA-BBBB-CCCC")}'`), 3, "2 from KV and the new one");
  assert.equal((await verify("PASSKEY2-AAAA-BBBB-CCCC", D(6)))[1].valid, true, "an old KV device still works");
  assert.equal((await verify("PASSKEY2-AAAA-BBBB-CCCC", D(9)))[1].reason, "device_limit");
  // Before migration 0022 (no pass_devices table): the KV list, as before.
  sql.exec("ALTER TABLE pass_devices RENAME TO pass_devices_x");
  assert.equal((await verify("PASSKEY3-AAAA-BBBB-CCCC", D(10)))[1].valid, true);
  assert.deepEqual(JSON.parse(store.get("passdev:" + kid("PASSKEY3-AAAA-BBBB-CCCC"))), [dh(D(10))]);
  sql.exec("ALTER TABLE pass_devices_x RENAME TO pass_devices");
  // Rounds: 3 a day, all-or-nothing even in a burst, and outside the everyone-together free cap.
  const w = T.windows(5);
  sql.exec(`INSERT OR REPLACE INTO ai_use (k, n, exp) VALUES ('gd:${w.day}', 100, 9999999999)`);
  const burst = await Promise.all(Array.from({ length: 6 }, (_, i) => round("PASSKEY1-AAAA-BBBB-CCCC", D(1 + (i % 2)))));
  assert.equal(burst.filter(x => x[0] === 200).length, 3, "burst: 3 a day");
  const refused = burst.find(x => x[0] === 429); assert.equal(refused[1].error, "pass_daily_limit"); assert.equal(refused[1].reset, w.dayEnd);
  assert.equal(get("passday:" + kid("PASSKEY1-AAAA-BBBB-CCCC").slice(0) + ":" + w.day), 3);
  assert.equal(sql.prepare("SELECT n FROM ai_use WHERE k = ?").get("gd:" + w.day).n, 100, "pass rounds don't take free slots");
  // A failed round is handed back.
  const failEnv = { ...penv, AI: { async run() { throw new Error("boom"); } } };
  [s] = await round("PASSKEY2-AAAA-BBBB-CCCC", D(6), failEnv); assert.equal(s, 429);
  assert.equal(get("passday:" + kid("PASSKEY2-AAAA-BBBB-CCCC") + ":" + w.day), 0, "failed round handed back");
  // The week's count KV had before the move is added once: 4 of 5 used, so one more round, then the week is full.
  store.set("passweek:" + kid("PASSKEY2-AAAA-BBBB-CCCC") + ":" + w.week, "4");
  let r2; [s, r2] = await round("PASSKEY2-AAAA-BBBB-CCCC", D(6));
  assert.equal(s, 200); assert.equal(get("passweek:" + kid("PASSKEY2-AAAA-BBBB-CCCC") + ":" + w.week), 5);
  [s, r2] = await round("PASSKEY2-AAAA-BBBB-CCCC", D(7)); assert.equal(s, 429); assert.equal(r2.error, "pass_weekly_limit");
  // Pass rounds count against the day's paid AI slice: with the free part and today's slice used, no AI call.
  sql.exec(`INSERT OR REPLACE INTO ai_use (k, n, exp) VALUES ('aiguard:${day}', 9000, 9999999999)`);
  const tight = { ...penv, AI_DAILY_STOP: "9000", AI_PAID_MONTHLY: String(get("aipaid:" + month) + L * 10) };
  const before = aiCalls;
  [s, r2] = await round("PASSKEY4-AAAA-BBBB-CCCC", D(11), tight);
  assert.equal(s, 429); assert.equal(r2.error, "ai_unavailable"); assert.equal(aiCalls, before);
  assert.equal(get("passday:" + kid("PASSKEY4-AAAA-BBBB-CCCC") + ":" + w.day), 0, "the pass round is handed back");
  const loose = { ...penv, AI_DAILY_STOP: "9000", AI_PAID_MONTHLY: "450000" };
  const paidBefore = get("aipaidday:" + day);
  [s] = await round("PASSKEY4-AAAA-BBBB-CCCC", D(11), loose); assert.equal(s, 200);
  assert.ok(get("aipaidday:" + day) > paidBefore, "a pass round's AI is counted in today's paid slice");
}

/* ---------- 9 and 10. The nightly job: a night_log row per step, idea_counts only when every count worked, pruning ---------- */
{
  const now = Math.floor(Date.now() / 1000), old = now - 41 * 86400;
  sql.exec(`INSERT INTO swipes (id, deck, exp) VALUES ('${"1".repeat(24)}', '[]', ${now - 10}), ('${"2".repeat(24)}', '[]', ${now + 86400})`);
  const keep = ["use:2026-10-01:ideas:x", "calls:2026-10-01:ideas:x", "fail:2026-10-01:ideas:x", "err:2026-10-01:ideas:x:4006", "aiguard:2026-10-01", "aipaid:2026-10",
    "aipaidday:2026-10-01", "reads:2026-10-01", "reqs:2026-10-01", "gd:20000", "dry:20000", "rg:20000", "rl:3:abc", "bonus:abc", "node:ideas:2026-10-01", "zz:unknown",
    "dd:20001:recent"];
  const gone = ["dd:20000:abc", "dw:2800:abc", "nd:20000:abc", "nw:2800:abc", "dev:free:abc", "net:free:abc", "rd:20000:abc", "passday:abc:20000", "passweek:abc:2800", "lognet:2026-10-01:abc"];
  for (const k of [...keep, ...gone]) sql.prepare("INSERT OR REPLACE INTO ai_use (k, n, exp) VALUES (?, 1, ?)").run(k, k === "dd:20001:recent" ? now - 39 * 86400 : old);
  const night = { ...env, GAP_FILL: "off", MAP_SCORE: "off" };
  await T.nightly(night);
  const notes = sql.prepare("SELECT step, ok, detail FROM night_log").all().map(r => ({ ...r }));
  assert.deepEqual(notes.map(r => r.step + ":" + r.ok), ["gapFill:1", "mapFill:1", "logCounts:1", "prune:1", "meter:1"], JSON.stringify(notes));
  assert.deepEqual(JSON.parse(notes.find(r => r.step === "prune").detail), { swipes: 1, counters: gone.length });
  assert.equal(count("swipes"), 1, "the live swipe link stays");
  for (const k of keep) assert.ok(sql.prepare("SELECT 1 FROM ai_use WHERE k = ?").get(k), "kept " + k);
  for (const k of gone) assert.ok(!sql.prepare("SELECT 1 FROM ai_use WHERE k = ?").get(k), "pruned " + k);
  assert.equal(count("idea_counts", `day = '${day}'`), 1);
  // A count that fails leaves the day's row alone and is logged as failed.
  sql.exec(`UPDATE idea_counts SET pool = 12345 WHERE day = '${day}'`);
  sql.exec("ALTER TABLE gap_ideas RENAME TO gap_ideas_x");
  await T.nightly(night);
  sql.exec("ALTER TABLE gap_ideas_x RENAME TO gap_ideas");
  assert.equal(sql.prepare(`SELECT pool FROM idea_counts WHERE day = '${day}'`).get().pool, 12345, "no row written from a failed count");
  assert.equal(sql.prepare("SELECT ok FROM night_log WHERE step = 'logCounts' ORDER BY rowid DESC LIMIT 1").get().ok, 0);
  // A night past a daily stop writes a "run" row and nothing else runs.
  T.USE.total.reqs = 1e9;
  await worker.scheduled({}, { ...night, REQUESTS_STOP: "10" }, { waitUntil() {} });
  T.USE.total.reqs = 0;
  const last = sql.prepare("SELECT step, ok, detail FROM night_log ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(last.step, "run"); assert.equal(last.ok, 0); assert.match(last.detail, /reqs/);
}

/* ---------- 12. Small fixes: swipe votes count once in a race, vote tables made once per isolate, no diag insert ---------- */
{
  const id = "3".repeat(24), deck = Array.from({ length: 5 }, (_, i) => ({ t: "Swipe idea " + i, c: "Room" }));
  sql.prepare("INSERT INTO swipes (id, deck, exp) VALUES (?, ?, ?)").run(id, JSON.stringify(deck), Math.floor(Date.now() / 1000) + 86400);
  const both = await Promise.all([call("/swipe/vote", { id, v: [1, 1, 1, 0, 0] }), call("/swipe/vote", { id, v: [0, 0, 0, 1, 1] })]);
  assert.equal(both.filter(x => x[1] && x[1].already).length, 1, "one of the two is told it was already swiped");
  assert.equal(sql.prepare("SELECT likes + passes AS n FROM swipe_votes WHERE key = 'swipe idea 0'").get().n, 1, "counted once");
  const creates = [], spy = { ...DB, prepare: q => { if (/^CREATE/.test(q)) creates.push(q); return DB.prepare(q); } };
  await call("/tagvotes", { votes: [{ k: "kite kit", i: ["Outdoors"] }] }, { origin: APP, ip: "50.0.0.1", e: { ...env, DB: spy } });
  await call("/tagwork", {}, { origin: APP, ip: "50.0.0.1", e: { ...env, DB: spy } });
  assert.deepEqual(creates, [], "no CREATE statements once the isolate has made the tables");
  assert.ok(!sql.prepare("SELECT name FROM sqlite_master WHERE name = 'diag'").get());
  assert.doesNotMatch(readFileSync(dir + "/worker.js", "utf8"), /INSERT INTO diag/);
}

console.log("launch tests passed");
