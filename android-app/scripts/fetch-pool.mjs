// Saves the AI service's shared idea list (/map) into pool/pool.json, so each build ships a copy inside the
// app. Run by CI before the web files are made. If the service can't answer, the last saved copy stays and
// the build goes on.
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const url = "https://wishwell-ai-ideas.shopmysticstudio.workers.dev/map";
const out = join(root, "pool", "pool.json");
try {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", origin: "https://localhost" }, body: "{}", signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const d = await r.json();
  if (!Array.isArray(d.pool) || d.pool.length < 50 || !d.f) throw new Error("only " + (d.pool || []).length + " ideas");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ v: d.v || "", at: new Date().toISOString(), pool: d.pool, f: d.f }));
  console.log(`Saved ${d.pool.length} ideas and ${Object.keys(d.f).length} AI scores to pool/pool.json`);
  const age = p => (d.f[p.k] && Array.isArray(d.f[p.k].age) ? d.f[p.k].age : [0, 1, 1]);
  console.log(`Age tags: ${d.pool.filter(p => age(p)[0]).length} for kids under 13, ${d.pool.filter(p => age(p)[1]).length} for teens, ${d.pool.filter(p => age(p)[2]).length} for adults.`);
} catch (e) {
  console.log(`Couldn't save the idea list (${e.message}). ${existsSync(out) ? "Keeping the last saved copy." : "This build ships without one."}`);
}
