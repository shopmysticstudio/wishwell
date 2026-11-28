// The no-AI matcher with tags: ages, no-tech, topic words from the details, one idea per kind,
// and the nightly tagger's new fields.
// Run: node server/ai-ideas/test/matcher.test.mjs
import assert from "node:assert/strict";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { _test: T } = (await import(dir + "/worker.js")).default;
const P = (t, c, lo, hi, kept = 2) => ({ k: T.ideaKey(t), t, c, lo, hi, shown: 4, kept, top: 0, cut: 0, ints: [] });
const pool = [P("Astronomy Book", "Science", 10, 30), P("Astronomy Book Collection", "Books", 35, 125), P("Portable Power Bank", "Tech", 15, 48),
  P("Mystery novel", "Books", 10, 20), P("Book light", "Books", 9, 24), P("Cozy Throw Blanket", "Room", 19, 44)];
const data = T.withSeeds({ pool, f: {} });
const q = (o) => ({ n: 8, ints: [], quiz: [], kept: [], cut: [], seen: [], top: [], budget: "any", age: "", lean: "", notes: "", want: [], notech: false, ...o });
const titles = r => r.map(i => i.title);

// One per kind: the two astronomy books never land in one round.
for (let i = 0; i < 20; i++) assert.ok(titles(T.rankPool(data, q({ ints: ["Space and science", "Books"], age: "teen" }), 8)).filter(t => /astronomy book/i.test(t)).length <= 1);
// Ages are a hard filter: a toddler gets only toddler-tagged ideas; an adult gets no young-kid ideas.
const tod = T.rankPool(data, q({ ints: ["Books", "Music"], age: "toddler" }), 8);
assert.ok(tod.length >= 3 && tod.every(i => T.tagOf(data, { k: T.ideaKey(i.title) }).a.includes("toddler")));
assert.ok(!titles(T.rankPool(data, q({ ints: ["Books", "Music"], age: "adult" }), 8)).some(t => /board book|toddler|baby/i.test(t)));
// No tech: nothing with a battery or screen.
assert.ok(!titles(T.rankPool(data, q({ ints: ["Tech", "Travel"], age: "adult", notech: true }), 8)).some(t => /power bank|adapter|headphones/i.test(t)));
// Topic words from the details: "horror fan" lifts the horror box set to the top for a reader.
for (let i = 0; i < 10; i++) assert.equal(T.rankPool(data, q({ ints: ["Books"], age: "adult", want: ["horror fan"] }), 8)[0].title, "Horror novel box set");
// A word ("pasta") lifts ideas that use it.
assert.ok(titles(T.rankPool(data, q({ ints: ["Cooking"], age: "adult", budget: "200", want: ["pasta"] }), 3)).some(t => /pasta/i.test(t)));
// readPayload keeps only known topic words and plain words.
const rp = T.readPayload({ want: ["Horror fan", "pasta", "Stephen King", "x", "cooking"], notech: true });
assert.deepEqual(rp.want, ["horror fan", "pasta", "cooking"]); assert.equal(rp.notech, true);
// Nightly tagger reads the new fields.
const items = [{ t: "Wooden xylophone", c: "Music", key: "wooden xylophone" }];
const got = T.parseFactors({ response: '[{"i":0,"kid":1,"teen":0,"adult":0,"ints":["Music"],"ages":["toddler","preschool","kitten"],"notech":1,"exp":0,"life":["music fan","astronaut"],"kind":"Xylophone!"}]' }, items);
assert.deepEqual(got[0].f.ages, ["toddler", "preschool"]); assert.equal(got[0].f.notech, 1); assert.deepEqual(got[0].f.life, ["music fan"]); assert.equal(got[0].f.kind, "xylophone");
const d2 = { pool: [P("Wooden xylophone", "Music", 20, 40, 0)], f: { "wooden xylophone": got[0].f } };
assert.deepEqual(titles(T.rankPool(d2, q({ ints: ["Music"], age: "toddler" }), 4)), ["Wooden xylophone"]);
// Interests to avoid ("doesn't like cooking"): ideas tagged for them are left out, unless the quiz picked that interest.
const av = T.readPayload({ avoid: ["Cooking", "Puzzles", "Nonsense"] });
assert.deepEqual(av.avoid, ["Cooking", "Puzzles"]);
const fam = { ints: ["Friends and parties", "Sports"], age: "adult", budget: "75" };
for (let i = 0; i < 5; i++) assert.ok(!T.rankPool(data, q({ ...fam, avoid: ["Cooking", "Puzzles"] }), 8).some(x => { const t = T.tagOf(data, data.pool.find(p => p.t === x.title)); return t && t.i.some(n => n === "Cooking" || n === "Puzzles"); }));
assert.ok(T.rankPool(data, q({ ints: ["Cooking"], age: "adult", avoid: ["Cooking"] }), 8).length > 0, "a picked interest wins over avoid");
console.log("matcher tests passed");
