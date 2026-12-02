// Beta on-device ranking support: /pool, /rank, /findings, swipe links and the leftover-AI gap job.
// Run: node server/ai-ideas/test/ondevice.test.mjs   (Node 22 or newer)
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
const call = async (path, body, code = "TESTCODE12", ip = "1.2.3.4") => {
  const h = { Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "CF-Connecting-IP": ip };
  if (code) h["x-beta-code"] = code;
  const later = [];
  const r = await worker.fetch(new Request("https://w.example" + path, { method: "POST", body: JSON.stringify(body), headers: h }), env, { waitUntil(p) { later.push(p); } });
  await Promise.all(later);
  return [r.status, r.status === 204 ? null : await r.json()];
};
const day = new Date().toISOString().slice(0, 10);
sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES
 ('beginner telescope','Beginner telescope','Science',100,200,2,3,1,0,'${day}','${day}'),
 ('portable power bank','Portable power bank','Tech',40,80,2,2,0,0,'${day}','${day}'),
 ('weather station','Weather station','Science',60,100,2,1,0,0,'${day}','${day}')`);
sql.exec(`INSERT INTO idea_factors VALUES ('beginner telescope','Beginner telescope','Science','{"age":[0,1,1],"ints":["Space and science"]}','m','${day}'),
 ('portable power bank','Portable power bank','Tech','{"age":[0,1,1],"ints":["Tech"]}','m','${day}'),
 ('weather station','Weather station','Science','{"age":[0,1,1],"ints":["Space and science"]}','m','${day}')`);
sql.exec(`INSERT INTO rounds (list_id, round, day, hour, surface, source, age, budget) VALUES ('l1',1,'${day}',9,'beta','ai','teen','any')`);
sql.exec(`INSERT INTO round_ideas (list_id, round, pos, idea_key, title, category, src, outcome) VALUES ('l1',1,0,'weather station','Weather station','Science','ai','kept'),('l1',1,1,'portable power bank','Portable power bank','Tech','ai','cut')`);

// Beta code needed.
assert.equal((await call("/pool", {}, ""))[0], 429);
let [s, b] = await call("/pool", {});
assert.equal(s, 200);
assert.equal(b.pool.filter(p => !p.seed).length, 3);
assert.ok(b.pool.some(p => p.seed) && b.tags && b.tags["wooden shape sorter"], "starter ideas and their tags come with the pool");
assert.deepEqual(b.seeds["teen|any"].map(x => x[0]), ["Weather station"]);
assert.ok(b.f["weather station"]);

// Server ranking with no AI: a Space fan gets the telescope and weather station, not the power bank.
[s, b] = await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" });
assert.equal(s, 200);
{ const t = b.ideas.map(i => i.title); assert.ok(t.includes("Beginner telescope") && t.includes("Weather station") && !t.some(x => /power bank/i.test(x)), t.join()); }
assert.equal(aiCalls, 0);

// The public site (no beta code) can use /rank too, still with no AI; /pool stays beta only.
[s, b] = await call("/rank", { n: 4, ints: ["Space and science"], budget: "any", age: "teen" }, "");
assert.equal(s, 200);
{ const t = b.ideas.map(i => i.title); assert.ok(t.includes("Beginner telescope") && t.includes("Weather station") && !t.some(x => /power bank/i.test(x)), t.join()); }
assert.equal(aiCalls, 0);
// Other origins can't.
{ const r = await worker.fetch(new Request("https://w.example/rank", { method: "POST", body: "{}", headers: { Origin: "https://evil.example", "content-type": "application/json" } }), env, { waitUntil() {} });
  assert.notEqual(r.status, 200); }
// Gendered gifts only when the lean asks for them.
{ const d = { pool: [{ k: "necklace", t: "Charm necklace", c: "Style", lo: 20, hi: 40, shown: 3, kept: 3, top: 1, cut: 0, ints: ["Style"] },
    { k: "beanie", t: "Knit beanie", c: "Style", lo: 15, hi: 25, shown: 3, kept: 2, top: 0, cut: 0, ints: ["Style"] }], f: {} };
  const q = { n: 4, ints: ["Style"], quiz: [], kept: [], cut: [], seen: [], budget: "any", age: "", lean: "" };
  assert.deepEqual(worker._test.rankPool(d, q, 4).map(i => i.title), ["Knit beanie"]);
  assert.equal(worker._test.rankPool(d, { ...q, lean: "fem" }, 4).length, 2); }

// Starter ideas: toddlers get only ideas made for them; adults and no age never get young-kid ideas.
[s, b] = await call("/rank", { n: 8, ints: ["Puzzles", "Outdoors"], budget: "200", age: "toddler" }, "");
assert.equal(s, 200);
assert.ok(b.ideas.length >= 4 && b.ideas.every(i => i.seed === 1), "toddler ideas are all starter ideas");
assert.ok(b.ideas.some(i => /wooden|sandbox|water play|ride-on|mud kitchen/i.test(i.title)));
assert.ok(!b.ideas.some(i => /telescope|weather station/i.test(i.title)));
for (const age of ["adult", ""]) {
  [s, b] = await call("/rank", { n: 8, ints: ["Books", "Travel", "Movies and shows"], budget: "any", age }, "");
  assert.equal(s, 200);
  assert.ok(b.ideas.length >= 4);
  assert.ok(!b.ideas.some(i => /kid|toddler|baby|picture book|board book|storybook|puppet/i.test(i.title)), "no young-kid ideas for " + (age || "no age"));
}
[s, b] = await call("/rank", { n: 8, ints: ["Cooking"], budget: "75", age: "adult" }, "");
assert.ok(b.ideas.some(i => /pasta|ravioli|olive oil|espresso|cheese|sauce|cook/i.test(i.title)));
assert.equal(aiCalls, 0);

// Findings: plain words and brand hashes are kept, a name hash is not.
const h = w => "h:" + createHash("sha256").update("wishwell-term:" + w).digest("hex").slice(0, 16);
[s] = await call("/findings", { dups: [["Moon lamp", "Moon phase lamp", 91]], gaps: ["weather", h("bluey"), h("sam"), "Weather!", "x"], m: [["space and science", "Beginner telescope", "kept"], ["cozy", "Weather station", "none"], ["sam", "Weather station", "cut"]] });
assert.equal(s, 204);
assert.deepEqual(sql.prepare("SELECT term FROM finding_gaps ORDER BY term").all().map(r => r.term), ["bluey", "weather"]);
assert.deepEqual(sql.prepare("SELECT a, b, sim FROM finding_dups").all().map(r => ({ ...r })), [{ a: "moon lamp", b: "moon phase lamp", sim: 91 }]);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM finding_matches").get().n, 3, "sam is a plain lowercase word, kept as a word");
assert.equal(sql.prepare("SELECT kept FROM finding_matches WHERE term = 'space and science'").get().kept, 1);

// Gap job: fills words reported twice, within what's left of the day, and logs its use.
await call("/findings", { gaps: [h("bluey")] });
sql.exec(`INSERT INTO ai_use (k, n, exp) VALUES ('use:${day}:ideas:x', 9500, 0), ('calls:${day}:ideas:x', 4, 0)`);
env.THIN_FILL = "off";
let r = await worker._test.gapFill(env);
assert.equal(r.ran, 0, "no room left after the margin");
sql.exec(`UPDATE ai_use SET n = 2000 WHERE k = 'use:${day}:ideas:x'`);
r = await worker._test.gapFill(env);
assert.equal(r.ran, 1);
assert.deepEqual(r.terms, ["bluey"]);
assert.deepEqual(sql.prepare("SELECT title FROM gap_ideas ORDER BY title").all().map(x => x.title), ["Cartoon dog plush", "Family board game"]);
assert.ok(sql.prepare("SELECT n FROM ai_use WHERE k LIKE 'use:%:gap:%'").get().n >= 30);
[s, b] = await call("/pool", {});
assert.ok(b.pool.some(p => p.t === "Cartoon dog plush" && p.gap === "bluey"));

// Thin spots: with room left and no reported words, the job grows the thinnest age and interest pairs,
// asking for safe gifts when the age is a young child, and never repeats a filled term.
{ const thin = await worker._test.thinTerms(env.DB, 50);
  assert.ok(thin.length >= 20 && thin.some(t => t.young) && thin.every(t => t.term.length > 5));
  assert.ok(!thin.some(t => /^(Cars|Beauty|Jewelry|Tech|Gaming), for a (baby|toddler|preschooler)/.test(t.term)));
  env.THIN_FILL = "on"; sql.exec(`UPDATE ai_use SET n = 2000 WHERE k = 'use:${day}:ideas:x'`);
  r = await worker._test.gapFill(env);
  assert.ok(r.thin.length >= 1 && r.ran >= 1);
  const again = await worker._test.thinTerms(env.DB, 200);
  assert.ok(!again.some(t => r.thin.includes(t.term)), "a filled thin spot is not asked again"); }

// Device tagging: untagged ideas go out, votes come back; an interest counts once 2 agree out of most lookers.
sql.exec(`INSERT INTO ideas (key, title, category, lo_sum, hi_sum, shown, kept, top, cut, first_day, last_day) VALUES ('glow yo yo','Glow yo yo','Other',5,10,1,0,0,0,'${day}','${day}')`);
[s, b] = await call("/tagwork", {});
assert.equal(s, 200); assert.ok(b.items.some(i => i.k === "glow yo yo")); assert.ok(!b.items.some(i => i.k === "weather station"), "ideas the gift map scored are skipped");
// Since Dec 1, 2026 the public website helps too (no code needed); WEB_TAGGING=off stops it.
assert.equal((await call("/tagwork", {}, ""))[0], 200, "public website may help");
for (let i = 0; i < 1; i++) assert.equal((await call("/tagvotes", { votes: [{ k: "Glow yo yo", i: ["Friends and parties", "Bogus"] }, { k: "Not an idea", i: ["Tech"] }] }))[0], 204);
assert.deepEqual(await worker._test.agreedVotes(env.DB), {}, "one vote is not enough");
// Dec 2: a network's vote counts once, so a beta page that asks every 20 seconds can't agree with itself.
await call("/tagvotes", { votes: [{ k: "glow yo yo", i: ["Friends and parties"] }] });
assert.deepEqual(await worker._test.agreedVotes(env.DB), {}, "the same network again does not count");
[s, b] = await call("/tagwork", {});
assert.ok(!b.items.some(i => i.k === "glow yo yo"), "ideas this network sorted are not handed out again");
await call("/tagvotes", { votes: [{ k: "glow yo yo", i: ["Friends and parties"] }] }, "TESTCODE12", "5.6.7.8");
assert.deepEqual(await worker._test.agreedVotes(env.DB), { "glow yo yo": ["Friends and parties"] });
assert.equal(sql.prepare("SELECT COUNT(*) n FROM tag_subs WHERE key = 'not an idea'").get().n, 0, "votes for unknown ideas are dropped");
for (const ip of ["9.8.7.1", "9.8.7.2"]) await call("/tagvotes", { votes: [{ k: "glow yo yo", i: ["Tech"] }] }, "TESTCODE12", ip);
assert.deepEqual(await worker._test.agreedVotes(env.DB), {}, "2 of 4 is not 60 percent");

// Swipe link: the giver stores a deck, the person swipes once without a code, the giver reads it back.
[s, b] = await call("/swipe/new", { deck: [1, 2, 3, 4, 5, 6].map(i => ({ t: "Idea " + i, c: "Room" })).concat([{ t: "Lego set", c: "Making" }]) });
assert.equal(s, 200);
const id = b.id;
[s, b] = await call("/swipe/get", { id }, "");
assert.equal(b.deck.length, 6, "brand titles left out");
[s, b] = await call("/swipe/vote", { id, v: [1, 0, 1, 1, 0, 1] }, "");
assert.equal(b.ok, true);
[s, b] = await call("/swipe/vote", { id, v: [0, 0, 0, 0, 0, 0] }, "");
assert.equal(b.already, true);
assert.equal((await call("/swipe/votes", { id }, ""))[0], 429);
[s, b] = await call("/swipe/votes", { id });
assert.deepEqual(b.votes, [1, 0, 1, 1, 0, 1]);
assert.equal(sql.prepare("SELECT likes FROM swipe_votes WHERE key = 'idea 1'").get().likes, 1);
// Round log takes the new sources.
assert.ok(worker._test.cleanLog({ lid: "a".repeat(32), r: 1, s: "beta", src: "mixed", ideas: [{ p: 0, t: "Weather station", c: "Science", src: "pool" }] }).ideas[0].src === "pool");
console.log("ondevice ok");
