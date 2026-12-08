// Back-tests the prospect model on drafted classes: score every player with only what was known on draft day
// (college data, combine, draft slot, the depth chart going into the draft), then compare with what happened.
// Outcomes: PPR points per team game since the draft (Sleeper stats) and today's FantasyCalc 1-QB dynasty value.
// Usage: node scripts/backtest.mjs [2025 2026]
import { readFileSync } from 'node:fs';
import { norm } from './lib.mjs';
import { scoreProspect, blend, MODEL_KEYS, MODEL_CATS } from '../js/prospect.js';

const J = f => JSON.parse(readFileSync(`data/${f}`, 'utf8'));
const json = async u => (await fetch(u)).json();
const years = process.argv.slice(2).map(Number).filter(Boolean);
const classes = years.length ? years : [2025, 2026];
const ref = J('reference.json');
const [players, fc] = await Promise.all([json('https://api.sleeper.app/v1/players/nfl'), json('https://api.fantasycalc.com/values/current?isDynasty=true&numQbs=1&numTeams=10&ppr=1')]);
const fcById = new Map(fc.map(x => [String(x.player.sleeperId), x.value]));
const season = Number((await json('https://api.sleeper.app/v1/state/nfl')).league_season);
const statsBy = {};
for (let s = Math.min(...classes); s <= season; s++) statsBy[s] = await json(`https://api.sleeper.app/v1/stats/nfl/regular/${s}`);
const teamGames = s => Math.max(1, ...Object.values(statsBy[s] || {}).map(v => v.gp || 0));
const byName = new Map();
for (const p of Object.values(players)) if (['QB', 'RB', 'WR', 'TE'].includes(p.position)) { const k = `${norm(p.full_name)}:${p.position}`; if (!byName.has(k) || Number(p.metadata?.rookie_year) > 0) byName.set(k, p); }

const rank = a => { const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = Array(a.length); let i = 0; while (i < idx.length) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2; i = j + 1; } return r; };
const pearson = (x, y) => { const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n; let sxy = 0, sx = 0, sy = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return sx && sy ? sxy / Math.sqrt(sx * sy) : null; };
const spearman = (x, y) => (x.length < 6 ? null : pearson(rank(x), rank(y)));

const rows = [];
for (const Y of classes) {
  const draft = J(`nfl-draft-${Y}.json`).players, pros = J(`prospects-${Y}.json`).players, teams = J(`nfl-teams-${Y}.json`);
  for (const d of draft) {
    if (d.overall == null) continue;
    const p = pros.find(x => x.espnId === d.espnId), sp = byName.get(`${norm(d.name)}:${d.pos}`);
    if (!p || !sp) continue;
    const sc = scoreProspect({ pros: p, pos: d.pos, pick: d.overall, abbr: d.teamAbbr, draftYear: Y, espnGrade: d.espnGrade, ref, teams });
    let pts = 0, g = 0, tg = 0;
    for (let s = Y; s <= season; s++) { const st = statsBy[s]?.[sp.player_id]; pts += st?.pts_ppr || 0; g += st?.gp || 0; tg += teamGames(s); }
    rows.push({ Y, name: d.name, pos: d.pos, pick: d.overall, sc, ppg: pts / tg, played: g / tg, fc: fcById.get(String(sp.player_id)) ?? 0 });
  }
}
console.log(`${rows.length} players scored (${classes.join(', ')}); outcomes through ${season} week ${teamGames(season)}\n`);

const noSit = r => ({ ...r.sc, opp1: null, opp2: null, teamOff: null });
const metricsOf = list => {
  const out = {};
  const add = (name, f) => { const pairs = list.map(r => [f(r), r]).filter(([v]) => v != null && Number.isFinite(v)); out[name] = { n: pairs.length, ppg: spearman(pairs.map(p => p[0]), pairs.map(p => p[1].ppg)), fc: spearman(pairs.map(p => p[0]), pairs.map(p => p[1].fc)) }; };
  add('draft pick (earlier = better)', r => -r.pick);
  add('ESPN grade', r => r.sc.grade);
  for (const k of MODEL_KEYS) if (k !== 'bonus') add(k, r => r.sc[k]);
  for (const c of MODEL_CATS) if (c.key !== 'scout') add(`[cat] ${c.label}`, r => blend(r.sc, {}, { [c.key]: 1, capital: 0, production: 0, profile: 0, situation: 0, scout: 0, ...{ [c.key]: 1 } }).cats[c.key]);
  add('MODEL overall (all components)', r => blend(r.sc, {}, null).overall);
  add('MODEL overall (no team situation)', r => blend(noSit(r), {}, null).overall);
  add('MODEL without capital (pure profile)', r => blend({ ...r.sc, capital: null, grade: null }, {}, null).overall);
  return out;
};
const show = (title, list) => {
  const m = metricsOf(list);
  console.log(`== ${title} (n=${list.length}) ==`);
  console.log('component'.padEnd(40), 'rho vs PPG/team game'.padEnd(22), 'rho vs dynasty value');
  for (const [k, v] of Object.entries(m)) console.log(k.padEnd(40), (v.ppg == null ? '-' : v.ppg.toFixed(2)).padEnd(22), v.fc == null ? '-' : v.fc.toFixed(2), `(n=${v.n})`);
  console.log();
};
for (const Y of classes) show(`Class ${Y}`, rows.filter(r => r.Y === Y));
show('All classes', rows);
for (const pos of ['QB', 'RB', 'WR', 'TE']) show(`All classes, ${pos}`, rows.filter(r => r.pos === pos));

// Hit rate: of the model's top 12 per class, how many are in the top 12 by outcome? (baseline: top 12 by draft pick)
for (const Y of classes) {
  const c = rows.filter(r => r.Y === Y);
  const top = (f, n = 12) => new Set([...c].sort((a, b) => f(b) - f(a)).slice(0, n).map(r => r.name));
  for (const [label, key] of [['PPG/team game', 'ppg'], ['dynasty value', 'fc']]) {
    const truth = top(r => r[key]);
    const hits = f => [...top(f)].filter(n => truth.has(n)).length;
    console.log(`Class ${Y} top-12 hit rate vs ${label}: model ${hits(r => blend(r.sc, {}, null).overall ?? -1)}, model w/o situation ${hits(r => blend(noSit(r), {}, null).overall ?? -1)}, draft pick ${hits(r => -r.pick)}`);
  }
}
// Biggest misses
for (const Y of classes) {
  const c = rows.filter(r => r.Y === Y).map(r => ({ ...r, m: blend(r.sc, {}, null).overall }));
  const mr = rank(c.map(r => -r.m)), or = rank(c.map(r => -(r.ppg + r.fc / 1000)));
  c.forEach((r, i) => { r.d = or[i] - mr[i]; r.mr = mr[i] + 1; r.or = or[i] + 1; });
  const fmt = r => `${r.name} (${r.pos}, pick ${r.pick}): model #${r.mr}, outcome #${r.or}`;
  console.log(`\nClass ${Y} — model too high:`, [...c].sort((a, b) => b.d * -1 - a.d * -1).slice(0, 5).map(fmt).join(' | '));
  console.log(`Class ${Y} — model too low :`, [...c].sort((a, b) => b.d - a.d).slice(0, 5).map(fmt).join(' | '));
}

if (process.env.DUMP) { const { writeFileSync } = await import('node:fs'); writeFileSync(process.env.DUMP, JSON.stringify(rows)); }
