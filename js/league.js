// Power rankings and standings with playoff odds, from Sleeper matchups plus the dynasty values the trade calculator uses.
import { state, current, leagueFor, loadMatchups, scoredThrough, ownerName, ownerStyle } from './data.js';
import * as trade from './trade.js';
import { esc } from './util.js';

const regWeeks = lg => (lg.league.settings.playoff_week_start || 15) - 1;
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

// Played weeks per team (points, opponent) and the weeks still to come (pairs of teams), straight from Sleeper's matchups.
async function load(lg) {
  const mu = await loadMatchups(lg), reg = regWeeks(lg), done = Math.min(scoredThrough(lg), reg, mu.length);
  const teams = new Map(lg.rosters.map(r => [r.roster_id, { id: r.roster_id, name: ownerName(lg, r.roster_id), pts: [], res: [] }]));
  const remaining = [];
  for (let wk = 1; wk <= Math.min(reg, mu.length); wk++) {
    const by = new Map();
    for (const m of mu[wk - 1]) if (m.matchup_id != null) (by.get(m.matchup_id) || by.set(m.matchup_id, []).get(m.matchup_id)).push(m);
    for (const [, g] of by) {
      if (g.length !== 2) continue;
      const [a, b] = g;
      if (wk <= done) {
        teams.get(a.roster_id).pts.push(a.points); teams.get(b.roster_id).pts.push(b.points);
        teams.get(a.roster_id).res.push(a.points > b.points ? 1 : a.points < b.points ? 0 : 0.5);
        teams.get(b.roster_id).res.push(b.points > a.points ? 1 : b.points < a.points ? 0 : 0.5);
      } else remaining.push([a.roster_id, b.roster_id, wk]);
    }
  }
  return { teams, remaining, done, reg };
}
const dynasty = async lg => {
  if (lg !== current()) return null;
  try { const ctx = await trade.buildContext(); return new Map([...ctx.teams.values()].map(t => [t.id, { v: t.strength, rank: t.strengthRank }])); } catch { return null; }
};
const owner = t => `<span class="own" style="${ownerStyle(t.name)}">${esc(t.name)}</span>`;
const norm = (vals, v) => { const lo = Math.min(...vals), hi = Math.max(...vals); return hi > lo ? (v - lo) / (hi - lo) : 0.5; };

/* ---------- power rankings ---------- */

let PWK = null, SEASON = null;   // week being viewed
function powerAt(data, dyn, k) {
  const list = [...data.teams.values()].map(t => {
    const pts = t.pts.slice(0, k), res = t.res.slice(0, k), last = pts.slice(-4);
    return { t, w: res.reduce((a, b) => a + b, 0), g: res.length, pf: pts.reduce((a, b) => a + b, 0), avg: mean(pts), recent: mean(last), dyn: dyn?.get(t.id) };
  });
  const rec = list.map(x => (x.g ? x.w / x.g : 0.5)), rc = list.map(x => x.recent), av = list.map(x => x.avg), dv = list.map(x => x.dyn?.v ?? 0);
  list.forEach((x, i) => {
    const parts = [];
    if (x.dyn) parts.push([0.4, norm(dv, x.dyn.v)]);
    if (k > 0) parts.push([0.25, norm(rec, rec[i])], [0.25, norm(rc, rc[i])], [0.1, norm(av, av[i])]);
    const wsum = parts.reduce((a, [w]) => a + w, 0) || 1;
    x.score = 100 * parts.reduce((a, [w, v]) => a + w * v, 0) / wsum;
  });
  list.sort((a, b) => b.score - a.score || b.pf - a.pf);
  list.forEach((x, i) => { x.rank = i + 1; });
  return list;
}

export async function powerHtml(season) {
  SEASON = season;
  const lg = leagueFor(season) || current(), data = await load(lg), dyn = await dynasty(lg);
  const done = data.done, k = PWK != null && PWK <= done ? PWK : done;
  const hist = Array.from({ length: done + 1 }, (_, w) => powerAt(data, dyn, w));
  const now = hist[k], prev = k > 0 ? hist[k - 1] : null;
  const prevRank = prev ? new Map(prev.map(x => [x.t.id, x.rank])) : null;
  const rows = now.map(x => {
    const d = prevRank ? prevRank.get(x.t.id) - x.rank : 0;
    const arrow = !prevRank ? '' : d > 0 ? `<b class="up">▲ ${d}</b>` : d < 0 ? `<b class="dn">▼ ${-d}</b>` : '<span class="tsub">–</span>';
    const rec = `${x.w % 1 ? x.w : Math.round(x.w)}-${x.g - x.w}`;
    const path = hist.slice(Math.max(0, k - 7), k + 1).map(h => h.find(y => y.t.id === x.t.id).rank);
    return `<tr><td class="rk">${x.rank}</td><td>${arrow}</td><td>${owner(x.t)}</td><td>${k ? rec : '–'}</td><td>${k ? f1(x.pf) : '–'}</td><td>${k ? f1(x.recent) : '–'}</td>
      <td>${x.dyn ? `#${x.dyn.rank}` : '–'}</td><td><span class="bar"><i style="width:${x.score}%"></i></span> ${f1(x.score)}</td><td class="path">${path.join(' → ')}</td></tr>`;
  }).join('');
  const weeks = Array.from({ length: done + 1 }, (_, w) => `<option value="${w}"${w === k ? ' selected' : ''}>${w ? `Through week ${w}` : 'Preseason (dynasty value only)'}</option>`).join('');
  return `<div class="lgp"><h2>Power rankings</h2>
    <p class="tsub">Score = ${dyn ? '40% dynasty lineup value (the trade calculator\'s values), ' : ''}${dyn ? '25' : '40'}% record, ${dyn ? '25' : '40'}% last four weeks of scoring, ${dyn ? '10' : '20'}% season scoring average. Arrows compare with the week before; dynasty value is as of today, so past weeks move only on results.</p>
    <label class="tsub">View <select id="pwk">${weeks}</select></label>
    <table class="lgt"><thead><tr><th>#</th><th></th><th>Team</th><th>Record</th><th>PF</th><th>Last 4 avg</th><th>Dynasty value</th><th>Score</th><th>Rank, recent weeks</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ---------- standings and playoff odds ---------- */

function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

function simulate(lg, data, dyn, N = 6000) {
  const ids = [...data.teams.keys()], S = lg.league.settings;
  const n = ids.length, spots = Math.min(n, S.playoff_teams || 6);
  const byes = spots - 2 ** Math.floor(Math.log2(spots)) > 0 ? 2 ** Math.ceil(Math.log2(spots)) - spots : 0;
  const all = [...data.teams.values()].flatMap(t => t.pts), leagueSd = Math.max(15, sd(all) || 22), leagueMean = mean(all) || 110;
  const dv = dyn ? [...dyn.values()].map(x => x.v) : [];
  const model = new Map(ids.map(id => {
    const t = data.teams.get(id), k = t.pts.length;
    let mu = leagueMean;
    if (k) mu = 0.6 * mean(t.pts) + 0.4 * mean(t.pts.slice(-4));
    else if (dyn) mu = leagueMean * (0.9 + 0.2 * norm(dv, dyn.get(id)?.v ?? 0));
    const sg = Math.sqrt((k * sd(t.pts) ** 2 + 4 * leagueSd ** 2) / (k + 4));
    return [id, { mu, sg, w: t.res.reduce((a, b) => a + b, 0), pf: t.pts.reduce((a, b) => a + b, 0) }];
  }));
  const consN = Math.min(4, n - spots);   // the consolation bracket is the bottom four finishers (draft slots 1.01-1.04); the two between it and the playoffs play in neither
  const tally = new Map(ids.map(id => [id, { cons: 0, playoff: 0, bye: 0, first: 0, last: 0, mostPF: 0, wins: 0, dist: new Map() }]));
  const rand = rng(1000 + data.done * 7 + lg.season), gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
  for (let i = 0; i < N; i++) {
    const w = new Map(ids.map(id => [id, model.get(id).w])), pf = new Map(ids.map(id => [id, model.get(id).pf]));
    for (const [a, b] of data.remaining) {
      const ma = model.get(a), mb = model.get(b), ya = ma.mu + ma.sg * gauss(), yb = mb.mu + mb.sg * gauss();
      pf.set(a, pf.get(a) + ya); pf.set(b, pf.get(b) + yb);
      if (ya > yb) w.set(a, w.get(a) + 1); else w.set(b, w.get(b) + 1);
    }
    const order = [...ids].sort((x, y) => w.get(y) - w.get(x) || pf.get(y) - pf.get(x));
    order.forEach((id, pos) => { const t = tally.get(id); if (pos < spots) t.playoff++; if (pos < byes) t.bye++; if (pos >= n - consN) t.cons++; if (pos === 0) t.first++; if (pos === n - 1) t.last++; });
    tally.get([...ids].sort((x, y) => pf.get(y) - pf.get(x))[0]).mostPF++;
    for (const id of ids) { const t = tally.get(id); t.wins += w.get(id); }
  }
  // schedule strength: average scoring level of the teams still to be faced
  const sos = new Map(ids.map(id => [id, []]));
  for (const [a, b] of data.remaining) { sos.get(a).push(model.get(b).mu); sos.get(b).push(model.get(a).mu); }
  return { spots, byes, consN, N, rows: ids.map(id => ({ id, t: data.teams.get(id), m: model.get(id), p: tally.get(id), sos: mean(sos.get(id)), left: sos.get(id).length })) };
}

const pc = (v, N) => { const x = v / N * 100; return x >= 99.95 ? 100 : x <= 0.05 ? 0 : x; };
const pcell = (v, N) => { const x = pc(v, N); return `<td class="pcell"><span class="bar"><i style="width:${x}%"></i></span> ${x === 100 ? '✔ 100' : x === 0 ? '0' : x < 1 ? '<1' : x >= 99 ? '>99' : Math.round(x)}%</td>`; };

export async function oddsHtml(season) {
  const lg = leagueFor(season) || current(), data = await load(lg), dyn = await dynasty(lg);
  const sim = simulate(lg, data, dyn), N = sim.N;
  const stand = [...sim.rows].sort((a, b) => b.m.w - a.m.w || b.m.pf - a.m.pf), rows = stand;
  const place = new Map(stand.map((r, i) => [r.id, i + 1]));
  const left = data.remaining.length ? Math.max(...sim.rows.map(r => r.left)) : 0;
  const rec = r => `${r.m.w % 1 ? r.m.w : Math.round(r.m.w)}-${r.t.res.length - r.m.w}`;
  const body = rows.map(r => `<tr><td class="rk">${place.get(r.id)}</td><td>${owner(r.t)}</td><td>${rec(r)}</td><td>${f1(r.m.pf)}</td><td>${f1(r.p.wins / N)}</td>
    ${pcell(r.p.playoff, N)}${sim.byes ? pcell(r.p.bye, N) : ''}${pcell(r.p.first, N)}${pcell(r.p.mostPF, N)}${pcell(r.p.cons, N)}${pcell(r.p.last, N)}<td>${r.left ? f1(r.sos) : '–'}</td></tr>`).join('');
  return `<div class="lgp"><h2>Standings and playoff odds</h2>
    <p class="tsub">${data.done >= data.reg ? 'The regular season is over: these are the final seeds.' : `${left} regular-season week${left === 1 ? '' : 's'} left.`} ${N.toLocaleString('en-US')} simulated finishes of the real remaining schedule.
      Each team scores around its form (60% season average, 40% last four weeks) with its own week-to-week swing. Playoff spots go by wins, then points for; ${sim.spots} of ${rows.length} teams qualify${sim.byes ? `, top ${sim.byes} get a bye` : ''}.</p>
    <table class="lgt"><thead><tr><th>#</th><th>Team</th><th>Record</th><th>PF</th><th>Exp. wins</th><th>Playoffs</th>${sim.byes ? '<th>Bye</th>' : ''}<th>#1 seed</th><th>Most PF</th><th>Consolation bracket</th><th>Last place</th><th>Rest-of-schedule opp. avg</th></tr></thead><tbody>${body}</tbody></table>
    <p class="tsub">Most PF matters for the payout options that pay it. The consolation bracket is the bottom ${sim.consN} finishers (the 1.01-1.04 draft slots, rule II.A); the teams between it and the playoffs are in neither. The toilet bowl and its punishment come out of that bracket (rule IV).</p></div>`;
}

const MOUNTED = new WeakSet();
export function mountPower(root) {
  if (MOUNTED.has(root)) return;
  MOUNTED.add(root);
  root.addEventListener('change', async e => { if (e.target.id === 'pwk') { PWK = Number(e.target.value); root.innerHTML = await powerHtml(SEASON); } });
}
