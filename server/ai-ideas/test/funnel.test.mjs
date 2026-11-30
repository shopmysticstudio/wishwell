// Visit funnel (/f): source on each browser and list, step flags, last step, time on site.
// Run: node server/ai-ideas/test/funnel.test.mjs   (Node 22 or newer)
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const sql = new DatabaseSync(":memory:");
let fresh = process.env.FRESH === "1";
const named = args => { const o = {}; args.forEach((v, i) => o["?" + (i + 1)] = v); return o; };
const prep = (q, a) => /\?\d/.test(q) ? [sql.prepare(q), [named(a)]] : [sql.prepare(q), a];
const stmt = q => { const st = { q, args: [], bind(...a) { st.args = a; return st; },
  async run() { const [p, a] = prep(q, st.args); return p.run(...a); },
  async all() { const [p, a] = prep(q, st.args); return { results: p.all(...a) }; },
  async first() { const [p, a] = prep(q, st.args); return p.get(...a) ?? null; } }; return st; };
const DB = { prepare: stmt, async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
const env = { DB, ALLOWED_ORIGINS: "https://shopmysticstudio.github.io", APP_ORIGINS: "https://localhost" };
const call = async (body, origin = "https://shopmysticstudio.github.io", path = "/f") => {
  const later = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: { Origin: origin, "content-type": "text/plain", "CF-Connecting-IP": "1.2.3.4" } }), env, { waitUntil(p) { later.push(p); } });
  await Promise.all(later);
  return r.status;
};
const row = v => sql.prepare("SELECT * FROM web_visitors WHERE vid = ?").get(v);

// With no tables yet, the first event makes them (like the round log does).
const A = "a".repeat(32), B = "b".repeat(32), L1 = "1".repeat(32), L2 = "2".repeat(32);
const srcA = { r: "www.Reddit.com", us: "", um: "", uc: "", d: "phone", w: "web" };
assert.equal(await call({ v: A, e: "landed", sec: 0, ...srcA }), 204);
let r = row(A);
assert.equal(r.src, "reddit"); assert.equal(r.ref, "reddit.com"); assert.equal(r.landed, 1); assert.equal(r.visits, 1);
assert.equal(r.stage, 1); assert.equal(r.last_step, "landed"); assert.equal(r.dev, "phone");

// Later events never change the first source.
await call({ v: A, e: "started", sec: 20, ...srcA, r: "instagram.com" });
await call({ v: A, e: "list", l: L1, sec: 25, ...srcA });
await call({ v: A, e: "round1", sec: 40, ...srcA });
await call({ v: A, e: "kept", sec: 60, ...srcA });
await call({ v: A, e: "rated", sec: 61, ...srcA });   // a lower step after a higher one keeps last_step
await call({ v: A, e: "time", sec: 30, ...srcA });    // time never goes down
r = row(A);
assert.equal(r.src, "reddit"); assert.equal(r.started, 1); assert.equal(r.round1, 1); assert.equal(r.kept, 1); assert.equal(r.rated, 1);
assert.equal(r.round2, 0); assert.equal(r.lists, 1); assert.equal(r.last_step, "kept"); assert.equal(r.stage, 5); assert.equal(r.secs, 61);
await call({ v: A, e: "landed", sec: 90, ...srcA });
assert.equal(row(A).visits, 2);
let ls = sql.prepare("SELECT * FROM list_source WHERE list_id = ?").get(L1);
assert.equal(ls.vid, A); assert.equal(ls.src, "reddit");

// utm tags win over the referrer; ig becomes instagram. A list made first still gets started set.
await call({ v: B, e: "list", l: L2, sec: 5, r: "", us: "IG", um: "Social", uc: "Holiday 2026!", d: "desktop" });
r = row(B);
assert.equal(r.src, "instagram"); assert.equal(r.utm_medium, "social"); assert.equal(r.utm_campaign, "holiday_2026");
assert.equal(r.started, 1); assert.equal(r.lists, 1); assert.equal(r.last_step, "started");
assert.equal(sql.prepare("SELECT src FROM list_source WHERE list_id = ?").get(L2).src, "instagram");
await call({ v: B, e: "pass", sec: 9 }); await call({ v: B, e: "buy", sec: 10 });
r = row(B); assert.equal(r.pass_tap, 1); assert.equal(r.buy_tap, 1); assert.equal(r.last_step, "pass_tap");

// Junk is dropped: bad ids, unknown steps, the Android app's origin, other sites.
const before = sql.prepare("SELECT COUNT(*) AS n FROM web_visitors").get().n;
assert.equal(await call({ v: "nope", e: "landed" }), 204);
assert.equal(await call({ v: "c".repeat(32), e: "drop table" }), 204);
assert.equal(await call({ v: "c".repeat(32), e: "list", l: "x" }), 204);
assert.equal(await call({ v: "c".repeat(32), e: "landed" }, "https://evil.example", "/v"), 403);
assert.equal(await call({ v: "c".repeat(32), e: "landed" }, "https://evil.example"), 403);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM web_visitors").get().n, before);
// The Android app: surface app, always phone; no tags means src play, Play referrer tags win.
const P = "9".repeat(32), Q = "8".repeat(32);
assert.equal(await call({ v: P, e: "landed", d: "desktop", w: "web" }, "https://localhost"), 204);
r = row(P); assert.equal(r.surface, "app"); assert.equal(r.dev, "phone"); assert.equal(r.src, "play");
await call({ v: Q, e: "list", l: "7".repeat(24), us: "reddit", um: "social", uc: "gifts" }, "https://localhost");
const T2 = "4".repeat(32); await call({ v: T2, e: "landed", r: "play.google.com", d: "tablet", w: "app", av: "5.1" }, "https://localhost");
assert.equal(row(T2).src, "play"); assert.equal(row(T2).dev, "tablet"); assert.equal(row(T2).ref, "play.google.com");
r = row(Q); assert.equal(r.src, "reddit"); assert.equal(r.surface, "app"); assert.equal(sql.prepare("SELECT surface FROM list_source WHERE list_id = ?").get("7".repeat(24)).surface, "app");
env.APP_FUNNEL = "off"; await call({ v: "6".repeat(32), e: "landed" }, "https://localhost"); assert.equal(row("6".repeat(32)), undefined);
await call({ v: "5".repeat(32), e: "landed" }); assert.equal(row("5".repeat(32)).surface, "web", "web still on"); delete env.APP_FUNNEL;
// Own site as referrer counts as direct; other domains are kept as the domain.
await call({ v: "d".repeat(32), e: "landed", r: "shopmysticstudio.github.io" });
assert.equal(row("d".repeat(32)).src, "direct");
await call({ v: "e".repeat(32), e: "landed", r: "news.ycombinator.com" });
assert.equal(row("e".repeat(32)).src, "news.ycombinator.com");
// Off switch.
env.FUNNEL = "off"; await call({ v: "f".repeat(32), e: "landed" }); assert.equal(row("f".repeat(32)), undefined); delete env.FUNNEL;
// The migration file makes the same tables.
const m = new DatabaseSync(":memory:");
for (const f of readdirSync(dir + "/migrations").sort()) m.exec(readFileSync(dir + "/migrations/" + f, "utf8"));
const cols = t => m.prepare("PRAGMA table_info(" + t + ")").all().map(c => c.name).join(",");
assert.equal(cols("web_visitors"), sql.prepare("PRAGMA table_info(web_visitors)").all().map(c => c.name).join(","));
assert.equal(cols("list_source"), sql.prepare("PRAGMA table_info(list_source)").all().map(c => c.name).join(","));
console.log("funnel tests passed");
