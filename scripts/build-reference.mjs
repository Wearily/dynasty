// Builds data/reference.json: the historical yardsticks the prospect model scores against.
//   - combine percentiles by position (nflverse combine, 2000-)           -> own RAS-style athletic score
//   - expected career value by draft pick and position (nflverse drafts)  -> draft capital
//   - age-at-draft percentiles by position                                -> age score
// Usage: node scripts/build-reference.mjs
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { parseCsv, n, inches, getRelease } from './lib.mjs';
import { metrics as prospectMetrics, quantiles } from '../js/prospect.js';

const POS = ['QB', 'RB', 'WR', 'TE'];

const get = getRelease;
const q101 = arr => { const a = [...arr].sort((x, y) => x - y); return a.length < 8 ? null : Array.from({ length: 101 }, (_, i) => +a[Math.min(a.length - 1, Math.round(i / 100 * (a.length - 1)))].toFixed(3)); };

const combine = await get('combine');
const metrics = {};
for (const pos of POS) {
  const rows = combine.filter(r => r.pos === pos);
  const m = {
    ht: rows.map(r => inches(r.ht)), wt: rows.map(r => n(r.wt)), forty: rows.map(r => n(r.forty)), bench: rows.map(r => n(r.bench)),
    vertical: rows.map(r => n(r.vertical)), broad: rows.map(r => n(r.broad_jump)), cone: rows.map(r => n(r.cone)), shuttle: rows.map(r => n(r.shuttle)),
    speedScore: rows.map(r => { const w = n(r.wt), f = n(r.forty); return w && f ? (w * 200) / f ** 4 : null; }),
  };
  metrics[pos] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, q101(v.filter(x => x != null))]).filter(([, v]) => v));
  metrics[pos].n = rows.length;
}

const picks = await get('draft_picks');
const rel = picks.filter(r => POS.includes(r.position) && Number(r.season) >= 2000 && Number(r.season) <= 2021);
const MAXPICK = 262;
const expected = {};
for (const pos of POS) {
  const rows = rel.filter(r => r.position === pos).map(r => ({ pick: Number(r.pick) + (Number(r.round) - 1) * 0, round: Number(r.round), av: n(r.w_av) ?? 0, ovr: null }));
  // overall pick number: nflverse gives the pick within the round, so rebuild it from the season's order
  expected[pos] = null;
}
// Rebuild overall pick numbers per season from round + pick-in-round using the whole draft (all positions).
const bySeason = {};
for (const r of picks) if (Number(r.season) >= 2000 && Number(r.season) <= 2021) (bySeason[r.season] ||= []).push(r);
const ovr = new Map();
for (const list of Object.values(bySeason)) {
  const roundSize = {};
  for (const r of list) roundSize[r.round] = Math.max(roundSize[r.round] || 0, Number(r.pick));
  const base = {}; let acc = 0;
  for (const rd of Object.keys(roundSize).map(Number).sort((a, b) => a - b)) { base[rd] = acc; acc += roundSize[rd]; }
  for (const r of list) ovr.set(r, base[r.round] + Number(r.pick));
}
for (const pos of POS) {
  const rows = rel.filter(r => r.position === pos).map(r => ({ o: ovr.get(r), av: n(r.w_av) ?? 0 })).filter(r => r.o);
  const out = [];
  for (let p = 1; p <= MAXPICK; p++) {
    const bw = 3 + p * 0.12; // wider smoothing later in the draft, where picks are sparser per position
    let sw = 0, sv = 0;
    for (const r of rows) { const w = Math.exp(-0.5 * ((r.o - p) / bw) ** 2); sw += w; sv += w * r.av; }
    out.push(sw > 0 ? +(sv / sw).toFixed(2) : 0);
  }
  // Earlier picks can't be worth less than later ones: pool adjacent violators, non-increasing.
  const blocks = out.map(v => ({ v, w: 1 }));
  for (let i = 0; i < blocks.length - 1;) {
    if (blocks[i].v < blocks[i + 1].v) { const a = blocks[i], b = blocks[i + 1]; blocks.splice(i, 2, { v: (a.v * a.w + b.v * b.w) / (a.w + b.w), w: a.w + b.w }); if (i) i--; } else i++;
  }
  expected[pos] = blocks.flatMap(b => Array(b.w).fill(+b.v.toFixed(2)));
}
const ageRows = {};
for (const pos of POS) ageRows[pos] = q101(picks.filter(r => r.position === pos && Number(r.season) >= 2008 && Number(r.season) <= 2022 && Number(r.round) <= 4).map(r => n(r.age)).filter(x => x && x > 18 && x < 30));

// Yardsticks for the college-production scores: every prospect in the pool (the last three classes), per position.
const pool = [];
for (const y of [2025, 2026, 2027]) { try { pool.push(...JSON.parse(await readFile(`data/prospects-${y}.json`, 'utf8')).players); } catch {} }
const bench = {};
for (const pos of POS) {
  const ms = pool.filter(p => p.pos === pos && p.seasons?.length).map(prospectMetrics);
  bench[pos] = Object.fromEntries(['ppg', 'recPg', 'rushPg', 'tdPg', 'eff', 'share', 'availRate', 'adjPpg', 'vsGood', 'sos'].map(k => [k, quantiles(ms.map(m => m[k]).filter(v => v != null))]).filter(([, v]) => v));
}
await mkdir('data', { recursive: true });
await writeFile('data/reference.json', JSON.stringify({ built: new Date().toISOString().slice(0, 10), source: 'nflverse combine + draft_picks', combine: metrics, expectedAv: expected, draftAge: ageRows, bench }) + '\n');
console.log('reference built', Object.fromEntries(POS.map(p => [p, [metrics[p].n, expected[p][0], expected[p][31], expected[p][100]]])));
