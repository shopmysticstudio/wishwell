// Which model answers a round, and loose JSON from the big model.
// Run: node server/ai-ideas/test/models.test.mjs   (Node 22 or newer)
import assert from "node:assert/strict";
const dir = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const worker = (await import(dir + "/worker.js")).default;
const store = new Map();
const KV = { async get(k) { return store.get(k) ?? null }, async put(k, v) { store.set(k, v) } };
const good = n => JSON.stringify([{ title: "Moon lamp " + n, category: "Room", lo: 20, hi: 40, why: "Glows at night", search: "moon lamp" }]);
// The big model's real slip: string values without quotes.
const loose = `[ {"title": silver necklace, "category": Style, "lo": 20, "hi": 60, "why": Baltic motive jewelry, "search": silver baltic necklace},
 {"title": "Star map print", "category": Room, "lo": 25, "hi": 45, "why": A night sky, framed, "search": star map print} ]`;
let calls = [], answer = {};
const AI = { async run(model) { calls.push(/8b/.test(model) ? "small" : "big"); return { response: answer[/8b/.test(model) ? "small" : "big"] }; } };
const env = { AI, KV, AI_GUARD: "off", BETA_ONLY: "false", BETA_CODE: "TESTCODE12", BETA_ROUNDS: "99", BETA_PER_NETWORK: "99", ALLOWED_ORIGINS: "https://shopmysticstudio.github.io" };
let ip = 0;
const call = async body => {
  const r = await worker.fetch(new Request("https://w.example/", { method: "POST", body: JSON.stringify({ n: 2, ints: ["Space"], budget: "any", ...body }), headers: {
    Origin: "https://shopmysticstudio.github.io", "content-type": "application/json", "x-device-id": "deviceMODELS00000001", "x-beta-code": "TESTCODE12", "CF-Connecting-IP": "7.7.7." + (++ip) } }), env, { waitUntil() {} });
  return [r.status, await r.json()];
};

// First round: big model. Its loose JSON is read, so the small model is not asked too.
calls = []; answer = { big: loose, small: good(1) };
let [s, b] = await call({});
assert.equal(s, 200); assert.deepEqual(calls, ["big"]);
const list = r => Array.isArray(r) ? r : r.ideas;
assert.deepEqual(list(b).map(i => i.title), ["Silver necklace", "Star map print"]);
assert.equal(list(b)[1].why, "A night sky, framed");
// Later round (they have seen ideas): small model only.
calls = []; answer = { big: good(2), small: good(3) };
[s, b] = await call({ seen: ["Silver necklace"] });
assert.equal(s, 200); assert.deepEqual(calls, ["small"]); assert.match(list(b)[0].title, /3/);
// Small model gives nothing usable: the big model answers.
calls = []; answer = { big: good(4), small: "Sorry, no ideas." };
[s, b] = await call({ kept: ["Moon lamp 3"] });
assert.equal(s, 200); assert.deepEqual(calls, ["small", "big"]); assert.match(list(b)[0].title, /4/);
// Switched off: later rounds use the big model again.
env.SMALL_AFTER_FIRST = "off";
calls = []; answer = { big: good(5), small: good(6) };
[s, b] = await call({ cut: ["Fuzzy socks"] });
assert.equal(s, 200); assert.deepEqual(calls, ["big"]);
console.log("models tests passed");
