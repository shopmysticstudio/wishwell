/* Wishwell public site (/app): "Help improve Wishwell on this device" (Dec 1, 2026).
   On unless turned off on the Share tab. Now and then, while the page is open, the browser is idle and the
   person has passed the age check (13 and up), it asks for up to 12 public gift idea titles that aren't sorted
   yet, sorts them into interests and places them on the gift map with a small text model that runs on the
   device (the beta's model, in ../beta/ml/), and sends back only that. Nothing about the person or their list.
   The model is about 13 MB: it is first downloaded only off mobile data; after that it also helps on mobile data.
   Skipped with data saver on, on a 2G connection, or on a battery under 20% that isn't charging.
   The gift map part is used only when the model, fitted on this device to ideas the AI already placed on the
   map, gets close enough on ideas it held back (same check as the beta). The server saves a score once 2
   networks agree.
   Since Dec 2 (Leo: "just a rate of voting"), it keeps going while the page stays open and visible: one batch
   of up to 12 every GAP_S seconds, until the server has nothing left for this network or the page is hidden. */
(() => {
"use strict";
const A = window.__WWH;
if (!A || !A.AI_ON) return;
const BASE = String(A.CFG.aiUrl || "").trim().replace(/\/+$/, "");
if (!BASE) return;
const ML = new URL("../beta/ml/", location.href).href;
const KEY = "wishwell-help-tag", MODEL_OK = "wishwell-help-model", VEC_KEY = "wishwell-help-vec-v1",
  MAP_KEY = "wishwell-help-map-v1", NEXT_KEY = "wishwell-help-next";
const TH = 0.3, WEAK_MS = 60, FIT_MAX = 240, GAP_S = 20;
const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
const helpOn = () => ls.get(KEY) !== "off";
const idle = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 2500 }) : setTimeout(f, 200));
const post = (path, body) => fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });

/* ---------- the text model (same as the beta's) ---------- */
const SYN = { "dunkin donuts": "dunkin", "dunkin'": "dunkin", "star bucks": "starbucks", "video games": "gaming",
  "videogames": "gaming", "vid games": "gaming", "legos": "lego", "tv shows": "shows", "t v": "tv", "k pop": "kpop",
  "k-pop": "kpop", "basket ball": "basketball", "foot ball": "football", "base ball": "baseball", "skate boarding": "skateboarding",
  "make up": "makeup", "work out": "workout", "working out": "workout", "the outdoors": "outdoors", "camp": "camping",
  "weather forecasting": "weather", "meteorology": "weather", "kitties": "cats", "kitty": "cats", "doggos": "dogs",
  "puppies": "dogs", "anime and manga": "anime manga", "true-crime": "true crime", "d&d": "dungeons and dragons", "dnd": "dungeons and dragons" };
const TYPO = { "puzzels": "puzzles", "puzles": "puzzles", "pokemon": "pokemon", "minecaft": "minecraft", "basketbal": "basketball",
  "soccor": "soccer", "footbal": "football", "gardning": "gardening", "photgraphy": "photography", "cookin": "cooking",
  "drawling": "drawing", "paintng": "painting", "readng": "reading", "fishin": "fishing", "huntin": "hunting", "musik": "music",
  "skincar": "skincare", "jewlery": "jewelry", "jewellery": "jewelry", "colour": "color", "favourite": "favorite", "theatre": "theater" };

function cleanText(t) {
  let s = " " + String(t || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[‘’`]/g, "'").replace(/'s\b/g, "").replace(/'/g, "").replace(/[^a-z0-9&\- ]+/g, " ").replace(/\s+/g, " ") + " ";
  for (const [a, b] of Object.entries(SYN)) s = s.split(" " + a + " ").join(" " + b + " ");
  s = s.split(" ").map(w => TYPO[w] || w).join(" ");
  return s.trim();
}
const unit = v => { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; return Float32Array.from(v, x => x / s); };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const pack = v => { const b = new Int8Array(v.length); v.forEach((x, i) => b[i] = Math.max(-127, Math.min(127, Math.round(x * 127)))); return btoa(String.fromCharCode(...new Uint8Array(b.buffer))); };
const unpack = s => { const u = Uint8Array.from(atob(s), c => c.charCodeAt(0)); return unit(Array.from(new Int8Array(u.buffer))); };
const MEAN = Float32Array.from([0.1361,-0.0323,-0.0621,0.1438,0.0423,0.0634,-0.1085,-0.1528,0.2101,0.0053,-0.0803,-0.0659,0.1199,-0.173,0.1259,0.1119,-0.0153,-0.0632,-0.0048,-0.1244,-0.1228,0.1087,0.0916,-0.0277,0.11,0.117,0.0068,-0.1162,0.0203,0.0694,-0.036,-0.1117,-0.012,-0.0157,0.0241,0.0886,-0.0658,-0.0553,-0.0091,0.0046,-0.0634,0.073,0.101,0.1054,-0.0695,0.0786,-0.0936,0.1185,0.0864,0.0125,-0.0441,0.1266,0.0715,0.061,0.0881,0.0417,0.0467,0.0589,0.0102,0.1515,-0.0828,-0.133,0.1277,0.0335,0.0192,0.1955,-0.0225,0.0044,-0.0316,0.1089,-0.007,-0.0567,-0.0651,0.0044,-0.0246,-0.1164,0.1023,-0.0205,0.0227,0.0116,0.1023,-0.0321,0.1216,0.01,-0.0486,0.04,0.2687,0.0436,-0.098,0.0127,-0.1339,0.0269,-0.063,-0.1799,-0.0712,0.0202,0.1166,0.112,0.0181,-0.0327]);
let EMB = null;
async function loadEmbedder() {
  if (!window.WebAssembly) return null;
  try {
    const m = await import(ML + "text_bundle.mjs");
    const fs = await m.FilesetResolver.forTextTasks(ML + "wasm");
    const e = await m.TextEmbedder.createFromOptions(fs, { baseOptions: { modelAssetPath: ML + "use.tflite" }, l2Normalize: true });
    ls.set(MODEL_OK, "1");
    e.embed("warm up");
    const ms = ["cozy reading nook blanket", "beginner telescope", "cat window perch"].map(t => { const t0 = performance.now(); e.embed(t); return performance.now() - t0; }).sort((a, b) => a - b)[1];
    return ms > WEAK_MS ? null : (EMB = e);
  } catch (err) { return null; }
}
function vec(text) {
  const k = cleanText(text); if (!k || !EMB) return null;
  try { return unit(Array.from(EMB.embed(k).embeddings[0].floatEmbedding, (x, i) => x - (MEAN[i] || 0))); } catch (e) { return null; }
}

/* ---------- gift map fit (same as the beta's) ---------- */
const W = { pool: [], f: {}, vec: new Map() };
const DBG = false;
const MAPF = ["hands", "social", "lasting", "outdoor", "skill"];
let mapM = null;
const strHash = t => { let h = 0; for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0; return h >>> 0; };
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c] || 1e-9;
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / d; if (k) for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-9));
}
// One fit per target on the same inputs: (X'X + lam I) w = X'y, the last input is the constant and isn't shrunk.
function ridgeAll(X, Ys, lam) {
  const d = X[0].length, A = Array.from({ length: d }, () => new Float64Array(d));
  for (const x of X) for (let i = 0; i < d; i++) { const xi = x[i]; if (xi) for (let j = 0; j < d; j++) A[i][j] += xi * x[j]; }
  for (let i = 0; i < d - 1; i++) A[i][i] += lam;
  return Ys.map(y => { const b = new Float64Array(d); X.forEach((x, n) => { for (let i = 0; i < d; i++) b[i] += x[i] * y[n]; }); return solve(A.map(r => Array.from(r)), Array.from(b)); });
}
const MAPT = [...MAPF, "a0", "a1", "a2"];
const mapY = (f, t) => t[0] === "a" ? (f.age[+t[1]] ? 1 : 0) : f[t];
function mapFit() {
  if (mapM !== null) return mapM;
  const rows = [];
  for (const p of W.pool || []) { const f = W.f[p.k], v = W.vec.get(p.k);
    if (f && v && Array.isArray(f.age) && f.age.length === 3 && MAPF.every(k => Number.isFinite(f[k]))) rows.push({ k: p.k, x: [...v, 1], f }); }
  if (rows.length < 80) return (mapM = false);
  const fit = rs => { const w = ridgeAll(rs.map(r => r.x), MAPT.map(t => rs.map(r => mapY(r.f, t))), 3); return Object.fromEntries(MAPT.map((t, i) => [t, w[i]])); };
  const held = r => strHash(r.k) % 5 === 0, tr = rows.filter(r => !held(r)), te = rows.filter(held);
  if (tr.length < 60 || te.length < 15) return (mapM = false);
  const w1 = fit(tr); let err = 0, n = 0, ok = 0;
  for (const r of te) { const g = mapGuess(w1, r.x); for (const k of MAPF) { err += Math.abs(g[k] - r.f[k]); n++; } if (g.age.every((v, i) => v === (r.f.age[i] ? 1 : 0))) ok++; }
  const mae = err / n, acc = ok / te.length;
  mapM = mae <= 0.9 && acc >= 0.6 ? { w: fit(rows), mae, acc } : false;
  if (DBG) document.getElementById("wwDebug").textContent += "\nmap fit " + rows.length + " ideas, off by " + mae.toFixed(2) + ", ages right " + acc.toFixed(2) + (mapM ? "" : " (not used)");
  return mapM;
}
function mapGuess(w, x) {
  const pr = t => dot(w[t], x), f = { age: [0, 1, 2].map(i => pr("a" + i) >= 0.5 ? 1 : 0) };
  if (!f.age.some(Boolean)) f.age = [0, 1, 1];
  for (const k of MAPF) f[k] = Math.max(0, Math.min(4, Math.round(pr(k))));
  return f;
}

/* ---------- when to help ---------- */
let busy = false, timer = 0, fitC = null;
async function ready() {
  const S = A.S;
  if (!helpOn() || busy || document.visibilityState !== "visible" || !S || !S.ageOk || S.u13) return false;
  if (Date.now() < +(ls.get(NEXT_KEY) || 0)) return false;
  const c = navigator.connection;
  if (c && (c.saveData || /2g/.test(c.effectiveType || ""))) return false;
  // The 13 MB model is first downloaded only off mobile data.
  if (c && c.type === "cellular" && ls.get(MODEL_OK) !== "1") return false;
  try { if (navigator.getBattery) { const b = await navigator.getBattery(); if (!b.charging && b.level < 0.2) return false; } } catch (e) {}
  return true;
}
const later = s => ls.set(NEXT_KEY, String(Date.now() + Math.max(60, Math.min(86400, +s || 3600)) * 1000));

// The ideas the AI already placed on the map (up to FIT_MAX of them), kept for a day.
async function mapData() {
  let c = null; try { c = JSON.parse(ls.get(MAP_KEY) || "null"); } catch (e) {}
  if (c && Date.now() - (c.at || 0) < 864e5) return c;
  try {
    const r = await post("/map", c && c.v ? { have: c.v } : {});
    if (!r.ok) return c;
    const d = await r.json();
    if (d.same && c) { c.at = Date.now(); ls.set(MAP_KEY, JSON.stringify(c)); return c; }
    const f = d.f || {};
    const pool = (d.pool || []).filter(p => p && p.k && p.t && f[p.k]).sort((a, b) => a.k < b.k ? -1 : 1).slice(0, FIT_MAX).map(p => ({ k: p.k, t: p.t, c: p.c }));
    const keep = { v: d.v || "", at: Date.now(), pool, f: Object.fromEntries(pool.map(p => [p.k, f[p.k]])) };
    ls.set(MAP_KEY, JSON.stringify(keep));
    return keep;
  } catch (e) { return c; }
}
// Vectors for those ideas, made in small steps while the device is idle and saved on it.
function fitVectors() {
  return new Promise(fin => {
    let saved = {}; try { saved = JSON.parse(ls.get(VEC_KEY) || "{}"); } catch (e) {}
    const keep = {}, todo = [];
    for (const p of W.pool) { if (saved[p.k]) { W.vec.set(p.k, unpack(saved[p.k])); keep[p.k] = saved[p.k]; } else todo.push(p); }
    const step = () => {
      if (document.visibilityState !== "visible") return fin(false);
      const t0 = performance.now();
      while (todo.length && performance.now() - t0 < 25) { const p = todo.shift(), v = vec(p.t + ". " + p.c); if (v) { W.vec.set(p.k, v); keep[p.k] = pack(v); } }
      if (todo.length) return idle(step);
      ls.set(VEC_KEY, JSON.stringify(keep)); fin(true);
    };
    step();
  });
}

const again = () => { clearTimeout(timer); timer = setTimeout(() => idle(help), GAP_S * 1000); };
async function help() {
  if (!(await ready())) return;
  busy = true;
  let go = false;
  try {
    if (!helpOn()) return;
    const r = await post("/tagwork", { n: 12 });
    if (!r.ok) return later(r.status === 429 ? 60 : 3600);
    const d = await r.json(), items = (d.items || []).slice(0, 12);
    if (!items.length) return later(d.wait || 21600);
    if (!(await loadEmbedder())) return later(86400);
    if (fitC === null) {
      const m = await mapData();
      let fit = false;
      if (m && m.pool && m.pool.length) { W.pool = m.pool; W.f = m.f || {}; if (await fitVectors()) fit = mapFit(); }
      fitC = fit;
    }
    const fit = fitC;
    const intV = A.INTS.map(i => [i[0], vec(i[0] + ": " + i[1])]).filter(x => x[1]);
    const votes = [];
    for (const it of items) {
      await new Promise(res => idle(res));
      const v = vec(it.t + ". " + it.c); if (!v) continue;
      const ints = intV.map(([n, iv]) => [n, dot(v, iv)]).filter(x => x[1] >= TH).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
      const f = fit ? mapGuess(fit.w, [...v, 1]) : null;
      if (f) f.ints = ints;
      votes.push(f ? { k: it.k, i: ints, f } : { k: it.k, i: ints });
    }
    // Turned off (here or by No thanks / the sharing switch) while this batch ran: send nothing.
    if (!helpOn()) return;
    if (votes.length) await post("/tagvotes", { votes }).catch(() => {});
    go = true;
  } catch (e) { later(3600); }
  finally { busy = false; }
  if (go) again();
}

/* ---------- the switch on the Share tab ---------- */
function helpSwitch() {
  const line = document.getElementById("shareSwLine");
  if (!line || document.getElementById("wwHelpLine")) return;
  const p = document.createElement("p"); p.className = "small"; p.id = "wwHelpLine";
  p.innerHTML = '<label><input type="checkbox" id="wwHelp"> Help improve Wishwell on this device</label> <span class="muted">Now and then, while this page is open and your device is idle, it sorts a few public gift ideas and places them on the gift map, and sends back only that. Nothing about you or your list.</span>';
  line.parentNode.insertBefore(p, line.nextSibling);
  const c = document.getElementById("wwHelp"); c.checked = helpOn();
  c.addEventListener("change", () => { ls.set(KEY, c.checked ? "on" : "off"); if (c.checked) { ls.set(NEXT_KEY, "0"); idle(help); } });
}
helpSwitch();
// Starts 5 seconds after the page opens (Leo, Dec 1).
setTimeout(() => idle(help), 5000);
// Picks up again when the page comes back into view.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") again(); });
})();
