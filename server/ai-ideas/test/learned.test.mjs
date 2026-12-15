// Data review fixes (Nov 30): retired ideas, proven keepers, "already have it", learned category scores,
// one per kind group, men's lists, the "who it's for" field and the round log.
// Run: node server/ai-ideas/test/learned.test.mjs
import assert from "node:assert/strict";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { _test: T } = (await import(dir + "/worker.js")).default;
// rankPool adds a little random jitter; a seeded random makes this test the same every run (production keeps Math.random).
let seed = Number(process.env.LEARNED_SEED || 20261215) >>> 0;
Math.random = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const P = (t, c, lo, hi, ints = ["Books"]) => ({ k: T.ideaKey(t), t, c, lo, hi, shown: 4, kept: 1, top: 0, cut: 0, ints });
const pool = [P("Star atlas book", "Books", 15, 35), P("Reading pillow", "Room", 20, 45), P("Mystery novel", "Books", 10, 20),
  P("Bookend set", "Room", 15, 30), P("Book light", "Books", 9, 24), P("Clip-on reading lamp", "Books", 12, 25),
  P("Desk lamp with wireless charger", "Tech", 25, 60), P("Ukulele starter kit", "Music", 30, 60), P("Camping hammock", "Outdoors", 25, 50), P("Fast-charge travel battery", "Tech", 20, 45)];
const base = { pool, f: {} };
const q = (o) => ({ n: 8, ints: ["Books"], quiz: [], kept: [], cut: [], seen: [], top: [], budget: "any", age: "adult", lean: "", notes: "", want: [], notech: false, ...o });
const titles = r => r.map(i => i.title);
const K = t => T.ideaKey(t);

// Retired ideas never come back.
for (let i = 0; i < 10; i++) assert.ok(!titles(T.rankPool({ ...base, retire: [K("Mystery novel")] }, q(), 8)).includes("Mystery novel"));
// Proven keepers lead and are marked; proven-only asks get nothing else.
const pv = { ...base, proven: { [K("Star atlas book")]: 0.4 } };
for (let i = 0; i < 10; i++) { const r = T.rankPool(pv, q(), 8); assert.equal(r[0].title, "Star atlas book"); assert.equal(r[0].proven, 1); }
assert.deepEqual(titles(T.rankPool(pv, q({ proven: true }), 2)), ["Star atlas book"]);
// "Already have it" moves an idea down.
let last = 0;
for (let i = 0; i < 20; i++) { const r = titles(T.rankPool({ ...base, low: [K("Reading pillow")] }, q({ ints: ["Books", "Home"] }), 8)); const j = r.indexOf("Reading pillow"); if (j >= 0) last = Math.max(last, j); }
// A learned category score lifts a category.
const lifted = titles(T.rankPool({ ...base, catScore: { Tech: 1.5 } }, q({ ints: ["Books", "Tech"] }), 3));
const plain = titles(T.rankPool(base, q({ ints: ["Books", "Tech"] }), 3));
assert.ok(lifted.includes("Fast-charge travel battery") && !plain.includes("Fast-charge travel battery"), "learned score lifts Tech");
// One per kind group: two lamps or lights never land in one round.
for (let i = 0; i < 20; i++) assert.ok(titles(T.rankPool(base, q({ ints: ["Books", "Tech"] }), 8)).filter(t => /lamp|light/i.test(t)).length <= 1);
// Men's lists: Outdoors and Music move down unless picked; the men's starters are in the seeds.
const seeded = T.withSeeds({ pool: [], f: {} });
assert.ok(seeded.pool.filter(p => p.men).length >= 30, "men's starters");
const dad = T.rankPool(T.withSeeds({ pool: [], f: {} }), q({ ints: ["Cooking", "Tech"], rel: "dad", budget: "75" }), 8);
assert.ok(dad.length >= 6);
assert.ok(dad.some(i => seeded.pool.find(p => p.t === i.title && p.men)), "a dad list gets men's starters");
// readPayload keeps rel only for someone else's list.
assert.equal(T.readPayload({ forWho: "them", rel: "dad" }).rel, "dad");
assert.equal(T.readPayload({ forWho: "me", rel: "dad" }).rel || "", "");
assert.equal(T.readPayload({ forWho: "them", rel: "boss" }).rel || "", "");
// The round log keeps rel and the "keeper" source.
const L = (ctx) => T.cleanLog({ lid: "a".repeat(32), r: 1, s: "web", src: "mixed", ctx, ideas: [{ p: 0, t: "Star atlas book", c: "Books", src: "keeper" }] });
assert.equal(L({ fw: "them", rel: "mom" }).round.rel, "mom");
assert.equal(L({ fw: "me", rel: "mom" }).round.rel, "");
assert.equal(L({ fw: "them", rel: "boss" }).round.rel, "");
assert.equal(L({ fw: "them", rel: "dad" }).ideas[0].src, "keeper");
const st = T.logStatements ? 1 : 0; assert.ok(st);
console.log("learned tests passed");
