// Adds `posValue` to data/reference.json: how much each position is worth in this league's lineup.
// League: 10 teams, 1 QB / 2 RB / 2 WR / 1 TE / 3 FLEX (RB, WR or TE), PPR. For each of the last full seasons it fills
// every starting slot with the best available scorers (flex slots go to the best leftovers), takes the first
// player left over at each position as "replacement level", and measures the points above replacement (VOR)
// of a hit at the position (the average of the top 8 finishers). Result: 0-10 score per position.
// Usage: node scripts/build-posvalue.mjs
import { readFile, writeFile } from 'node:fs/promises';

const TEAMS = 10, START = { QB: 1, RB: 2, WR: 2, TE: 1 }, FLEX = 3, FLEX_POS = ['RB', 'WR', 'TE'];
const SEASONS = [2021, 2022, 2023, 2024, 2025];
const J = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); };
const players = await J('https://api.sleeper.app/v1/players/nfl');
const posOf = Object.fromEntries(Object.entries(players).filter(([, p]) => START[p.position]).map(([id, p]) => [id, p.position]));

const perSeason = [];
for (const season of SEASONS) {
  const stats = await J(`https://api.sleeper.app/v1/stats/nfl/regular/${season}`);
  const by = { QB: [], RB: [], WR: [], TE: [] };
  for (const [id, s] of Object.entries(stats)) if (posOf[id] && s.gp && s.pts_ppr > 0) by[posOf[id]].push(s.pts_ppr);
  for (const k in by) by[k].sort((a, b) => b - a);
  const used = { QB: TEAMS * START.QB, RB: TEAMS * START.RB, WR: TEAMS * START.WR, TE: TEAMS * START.TE };
  for (let i = 0; i < TEAMS * FLEX; i++) {   // flex slots: best leftover among RB / WR / TE
    const best = FLEX_POS.map(p => [p, by[p][used[p]] ?? -1]).sort((a, b) => b[1] - a[1])[0][0];
    used[best]++;
  }
  const out = {};
  for (const p of Object.keys(by)) {
    const repl = by[p][used[p]] ?? 0, top = by[p].slice(0, 8);
    out[p] = { repl, vor: top.reduce((a, v) => a + v - repl, 0) / top.length, started: used[p] };
  }
  perSeason.push(out); console.log(season, JSON.stringify(out));
}
const avg = p => perSeason.reduce((a, s) => a + s[p].vor, 0) / perSeason.length;
const raw = Object.fromEntries(['QB', 'RB', 'WR', 'TE'].map(p => [p, avg(p)]));
const max = Math.max(...Object.values(raw));
const posValue = Object.fromEntries(Object.entries(raw).map(([p, v]) => [p, +(10 * v / max).toFixed(2)]));
const ref = JSON.parse(await readFile('data/reference.json', 'utf8'));
ref.posValue = { score: posValue, vor: Object.fromEntries(Object.entries(raw).map(([p, v]) => [p, Math.round(v)])), lineup: '10 teams, 1QB 2RB 2WR 1TE 3FLEX, PPR', seasons: SEASONS };
await writeFile('data/reference.json', JSON.stringify(ref) + '\n');
console.log(posValue);
