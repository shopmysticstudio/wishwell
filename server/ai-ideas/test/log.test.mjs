// Test the anonymous round log (/log) with node:sqlite standing in for D1.
// Run: node server/ai-ideas/test/log.test.mjs   (Node 22 or newer)
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const sql = new DatabaseSync(":memory:");
const named = args => { const o = {}; args.forEach((v, i) => o["?" + (i + 1)] = v); return o; };
const stmt = q => { const st = { args: [], bind(...a) { st.args = a; return st; }, async run() { return sql.prepare(q).run(named(st.args)); } }; return st; };
let hitsLeft = 1000;
const env = { DB: { prepare: stmt }, ALLOWED_ORIGINS: "https://shopmysticstudio.github.io", APP_ORIGINS: "https://localhost",
  HITS: { async limit() { return { success: hitsLeft-- > 0 }; } } };
const pending = [];
const ctx = { waitUntil(p) { pending.push(p); } };
const log = async (body, origin = "https://shopmysticstudio.github.io", at = "/log") => {
  const r = await worker.fetch(new Request("https://w.example" + at, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: origin, "content-type": "text/plain;charset=UTF-8", "CF-Connecting-IP": "1.1.1.1" } }), env, ctx);
  await Promise.all(pending.splice(0)); return r.status;
};
const lid = "a".repeat(32);
// A round: quiz answers and ideas shown; Details text, names and junk are dropped.
assert.equal(await log({ lid, r: 1, s: "beta", src: "mixed", ctx: { fw: "them", age: "teen", lean: "zzz", style: "Cozy", budget: "75",
  ints: ["Tech", "Not real", "Gaming"], quiz: ["sat2=1", "ears=2", "bad quiz", "x=9"], det: true, notes: "Sam loves trains", name: "Sam" },
  ideas: [{ p: 0, t: "Moon phase desk lamp", c: "Room", src: "ai", lo: 20, hi: 40 }, { p: 1, t: "Puzzle book collection", c: "Books", src: "starter", lo: 10, hi: 20 },
    { p: 2, t: "Nike running shoes", c: "Style", src: "ai" }, { p: 99, t: "Too far", c: "Room" }] }), 204);
const r = { ...sql.prepare("SELECT * FROM rounds").get() };
assert.equal(r.list_id, lid); assert.equal(r.surface, "beta"); assert.equal(r.for_who, "them"); assert.equal(r.lean, ""); assert.equal(r.style, "Cozy");
assert.deepEqual(JSON.parse(r.ints), ["Tech", "Gaming"]); assert.deepEqual(JSON.parse(r.quiz), ["sat2=1", "ears=2"]); assert.equal(r.has_details, 1);
assert.ok(r.hour >= 0 && r.hour < 24 && /^\d{4}-\d{2}-\d{2}$/.test(r.day));
assert.ok(!JSON.stringify(r).includes("Sam") && !JSON.stringify(r).includes("trains"));
assert.deepEqual(sql.prepare("SELECT pos, title, src, outcome FROM round_ideas ORDER BY pos").all().map(x => ({ ...x })), [
  { pos: 0, title: "Moon phase desk lamp", src: "ai", outcome: "none" }, { pos: 1, title: "Puzzle book collection", src: "starter", outcome: "none" }]);
// Outcomes change as they change their mind.
await log({ lid, out: [[1, 0, "kept", 2], [1, 1, "cut", 0]] });
await log({ lid, out: [[1, 0, "top", 1], [1, 5, "kept", 1], [1, 1, "bogus", 0]] });
assert.deepEqual(sql.prepare("SELECT pos, outcome, rank FROM round_ideas ORDER BY pos").all().map(x => ({ ...x })), [
  { pos: 0, outcome: "top", rank: 1 }, { pos: 1, outcome: "cut", rank: 0 }]);
// Per-idea taps (5th number: 1 Buy, 2 shared, 4 Compare): kept once made, junk ignored, older 4-number updates leave them alone.
await log({ lid, out: [[1, 0, "top", 1, 3], [1, 1, "cut", 0, 4]] });
await log({ lid, out: [[1, 0, "top", 1], [1, 1, "cut", 0, 99]] });
assert.deepEqual(sql.prepare("SELECT pos, outcome, buy_tap, share_tap, cmp_tap FROM round_ideas ORDER BY pos").all().map(x => ({ ...x })), [
  { pos: 0, outcome: "top", buy_tap: 1, share_tap: 1, cmp_tap: 0 }, { pos: 1, outcome: "cut", buy_tap: 0, share_tap: 0, cmp_tap: 1 }]);
// A live "more like this" idea joins the same round; resending the round changes nothing else.
await log({ lid, r: 1, s: "beta", src: "mixed", ctx: { fw: "me" }, ideas: [{ p: 2, t: "Beginner telescope", c: "Science", src: "rec", lo: 60, hi: 120 }] });
assert.equal(sql.prepare("SELECT for_who FROM rounds").get().for_who, "them");
assert.equal(sql.prepare("SELECT src FROM round_ideas WHERE pos = 2").get().src, "rec");
// The Android app may log too; other sites and bad ids may not.
assert.equal(await log({ lid: "b".repeat(32), r: 1, s: "app", src: "ai", ctx: {}, ideas: [{ p: 0, t: "Star map print", c: "Room", src: "ai" }] }, "https://localhost"), 204);
assert.equal(sql.prepare("SELECT surface FROM rounds WHERE list_id = ?1").get({ "?1": "b".repeat(32) }).surface, "app");
assert.equal(await log({ lid, r: 2, ideas: [{ p: 0, t: "x y" }] }, "https://evil.example"), 403);
await log({ lid: "not-hex", r: 1, ideas: [{ p: 0, t: "Lamp", c: "Room" }] });
assert.equal(sql.prepare("SELECT COUNT(*) c FROM rounds").get().c, 2);
// Past picks shared later are marked as backfill.
await log({ lid: "d".repeat(32), r: 2, bf: 1, s: "web", src: "ai", ctx: {}, ideas: [{ p: 0, t: "Star atlas", c: "Books", src: "ai" }] });
assert.equal(sql.prepare("SELECT backfill FROM rounds WHERE list_id = ?").get("d".repeat(32)).backfill, 1);
assert.equal(sql.prepare("SELECT backfill FROM rounds WHERE list_id = ?").get(lid).backfill, 0);
sql.exec("DELETE FROM rounds WHERE list_id = '" + "d".repeat(32) + "'");
// Past the per-network limit, quietly dropped.
hitsLeft = 0; await log({ lid: "c".repeat(32), r: 1, ideas: [{ p: 0, t: "Lamp", c: "Room" }] });
assert.equal(sql.prepare("SELECT COUNT(*) c FROM rounds").get().c, 2);
console.log("all log tests passed");
// The short path /r is the same as /log (some blockers drop paths called /log).
hitsLeft = 1000;
{
  const lid2 = "0123456789abcdef0123456789abcdef";
  assert.equal(await log({ lid: lid2, r: 1, s: "app", src: "ai", ctx: { fw: "me" }, ideas: [{ p: 0, t: "Star map poster", c: "Room", src: "ai", lo: 20, hi: 40 }] }, "https://shopmysticstudio.github.io", "/r"), 204);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM rounds WHERE list_id = ?1").get({ "?1": lid2 }).n, 1);
  assert.equal(await log({ lid: lid2, out: [[1, 0, "kept", 1]] }, "https://shopmysticstudio.github.io", "/r"), 204);
  assert.equal(sql.prepare("SELECT outcome FROM round_ideas WHERE list_id = ?1").get({ "?1": lid2 }).outcome, "kept");
}
console.log("short path ok");

// A live table made before the tap columns gets them added on the first failed update, and the update then lands.
{
  const old = new DatabaseSync(":memory:");
  old.exec("CREATE TABLE rounds (list_id TEXT NOT NULL, round INTEGER NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL, surface TEXT NOT NULL, source TEXT NOT NULL, for_who TEXT NOT NULL DEFAULT '', age TEXT NOT NULL DEFAULT '', lean TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT '', budget TEXT NOT NULL DEFAULT '', ints TEXT NOT NULL DEFAULT '[]', quiz TEXT NOT NULL DEFAULT '[]', has_details INTEGER NOT NULL DEFAULT 0, backfill INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (list_id, round))");
  old.exec("CREATE TABLE round_ideas (list_id TEXT NOT NULL, round INTEGER NOT NULL, pos INTEGER NOT NULL, idea_key TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, src TEXT NOT NULL, lo INTEGER NOT NULL DEFAULT 0, hi INTEGER NOT NULL DEFAULT 0, outcome TEXT NOT NULL DEFAULT 'none', rank INTEGER NOT NULL DEFAULT 0, changed_day TEXT NOT NULL DEFAULT '', PRIMARY KEY (list_id, round, pos))");
  const lid3 = "c".repeat(32);
  old.exec(`INSERT INTO round_ideas (list_id, round, pos, idea_key, title, category, src) VALUES ('${lid3}', 1, 0, 'k', 'Desk lamp', 'Room', 'ai')`);
  const st2 = q => { const st = { args: [], bind(...a) { st.args = a; return st; }, async run() { return old.prepare(q).run(named(st.args)); } }; return st; };
  const env2 = { ...env, DB: { prepare: st2 } };
  const r2 = await worker.fetch(new Request("https://w.example/log", { method: "POST", body: JSON.stringify({ lid: lid3, out: [[1, 0, "kept", 1, 1]] }),
    headers: { Origin: "https://shopmysticstudio.github.io", "content-type": "text/plain", "CF-Connecting-IP": "1.1.1.2" } }), env2, ctx);
  await Promise.all(pending.splice(0));
  assert.equal(r2.status, 204);
  assert.deepEqual({ ...old.prepare("SELECT outcome, buy_tap FROM round_ideas").get() }, { outcome: "kept", buy_tap: 1 });
}
console.log("taps ok");
