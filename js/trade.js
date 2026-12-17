// Trade calculator. Two layers:
//   1. an engine (pure functions): market value of every asset, then each team's OWN valuation of a deal
//      (lineup fit, contender/rebuilder window, crucial-player premium, roster spots, star-power curve, depth discount);
//   2. a panel (HTML + events) with team pickers, asset lists, sliders and a verdict.
import { state, current, sleeper, loadStats, ownerName, ownerOrder, loadMarket, loadStarts, upcomingClass } from './data.js';
import * as model from './model.js';
import * as store from './store.js';
import { ruleLink } from './rules.js';
import { esc, norm } from './util.js';

/* ================= settings ================= */

export const SETTINGS = [
  // key, label, min, max, step, default, help, group
  ['margin', 'Win margin they need', 0, 0.3, 0.01, 0.05, 'How far ahead (by their own valuation) the receiving team must come out to say yes. Raise it for a pickier partner.', 'Deal'],
  ['maxGap', 'Most extra bodies', 1, 6, 1, 3, 'A team that would receive this many more players than it sends (4-for-1 is a gap of 3) is told it is not a realistic offer, however the values add up.', 'Deal'],
  ['star', 'Star premium', 1, 2, 0.05, 1.1, 'How steeply value rises for the very best assets. Higher = one star is worth much more than several good players.', 'Deal'],
  ['decay', 'Depth discount', 0.5, 1, 0.01, 0.9, 'Each extra piece on a side counts for less than the one before (1 = no discount). Picks count as half a piece because they take no roster spot.', 'Deal'],
  ['spotTax', 'Roster-spot cost', 0, 2, 0.1, 1, 'How much it costs a team to cut someone to fit incoming players.', 'Deal'],
  ['need', 'Lineup fit', 0, 2, 0.05, 1, 'How much a player is worth less to a team where he would not start (needs your 1QB / 2RB / 2WR / 3 FLEX / 1TE lineup).', 'Team context'],
  ['window', 'Contender vs rebuilder', 0, 2, 0.05, 1, 'Contenders pay more for proven players and less for picks and youth. Rebuilders the reverse.', 'Team context'],
  ['crucial', 'Crucial-player premium', 0, 2, 0.05, 1, 'Extra price on a starter the receiving team depends on: started every healthy week, thin behind him, or their only QB.', 'Team context'],
  ['devy', 'Prospect (devy) scale', 0, 1, 0.01, 0.45, 'KeepTradeCut devy values are on a bigger scale than dynasty values, so they are scaled down by this much.', 'Picks and prospects'],
  ['board', 'Use my class board for picks', 0, 1, 0.05, 0.5, 'How much a current-year pick is valued by the prospect my board expects at that slot, rather than the market price of the pick.', 'Picks and prospects'],
  ['future', 'Future-year discount', 0.6, 1, 0.01, 0.9, 'Each year further out multiplies a pick by this.', 'Picks and prospects'],
  ['r1', '1st-round picks', 0.5, 1.5, 0.01, 1, 'Multiplier on every 1st-round pick.', 'Picks and prospects'],
  ['r2', '2nd-round picks', 0.5, 1.5, 0.01, 1, 'Multiplier on every 2nd-round pick.', 'Picks and prospects'],
  ['r3', '3rd/4th-round picks', 0.5, 1.5, 0.01, 1, 'Multiplier on every 3rd- and 4th-round pick.', 'Picks and prospects'],
  ['rookie', 'Rookies', 0.5, 1.5, 0.01, 1, 'Multiplier on players in their first NFL season.', 'Players'],
  ['QB', 'QBs', 0.5, 1.5, 0.01, 1, 'Multiplier on every QB.', 'Players'],
  ['RB', 'RBs', 0.5, 1.5, 0.01, 1, 'Multiplier on every RB.', 'Players'],
  ['WR', 'WRs', 0.5, 1.5, 0.01, 1, 'Multiplier on every WR.', 'Players'],
  ['TE', 'TEs', 0.5, 1.5, 0.01, 1, 'Multiplier on every TE.', 'Players'],
  ['age', 'Youth lean', -1, 1, 0.05, 0, 'Positive favours younger players, negative favours older ones (by distance from each position\'s prime age).', 'Players'],
  ['trend', 'Momentum', 0, 1, 0.05, 0, 'Nudges value by the player\'s 30-day trend in the market.', 'Players'],
];
const DEF = Object.fromEntries(SETTINGS.map(s => [s[0], s[5]]));
const TOGGLES = [['context', 'Team context (fit, window, roster spots)', true], ['crucialOn', 'Crucial-player resistance', true], ['futureEst', 'Estimate future-class picks by current dynasty ranking (expected slot, pulled toward the middle the further out)', true], ['anyRoster', 'Ignore rosters: any player or pick on either side (for testing past trades)', false]];

const settings = () => ({ ...DEF, ...Object.fromEntries(TOGGLES.map(([k, , d]) => [k, d])), ...store.get(['trade', 'settings'], {}) });
const PRIME = { QB: 28, RB: 25, WR: 26, TE: 27 };
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ord = n => ['', '1st', '2nd', '3rd', '4th', '5th'][n] || `${n}th`;

/* ================= context: market, rosters, windows ================= */

let CTX = null;
export async function buildContext() {
  const lg = current(), market = await loadMarket();
  const starts = await loadStarts(lg).catch(() => new Map());
  const byId = new Map(state.players.map(p => [p.id, p]));
  const flex = (lg.league.roster_positions || []).filter(x => /FLEX/.test(x)).length;
  const slots = { QB: 1, RB: 2 + 0.45 * flex, WR: 2 + 0.45 * flex, TE: 1 + 0.1 * flex };
  const maxRoster = (lg.league.roster_positions || []).length + (lg.league.settings.reserve_slots || 0) + (lg.league.settings.taxi_slots || 0);
  const year = lg.season;
  const y0 = upcomingClass(), rounds = lg.league.settings.draft_rounds || 4;
  const order = model.draftOrder(y0);
  const traded = s => new Map(state.traded.filter(t => Number(t.season) === s).map(t => [`${t.round}:${t.roster_id}`, t.owner_id]));
  const teams = new Map();
  for (const r of lg.rosters) {
    const players = (r.players || []).map(id => byId.get(id)).filter(Boolean).map(p => {
      const m = market.players.get(p.id), age = p.birth ? (Date.now() - Date.parse(p.birth)) / 31557600000 : m?.age ?? null;
      return { type: 'player', id: `p:${p.id}`, pid: p.id, name: p.name, pos: p.pos, team: p.team, age, rookie: p.rookieYear === lg.season || p.rookieYear === year, value: m?.value ?? 0, trend: m?.trend ?? 0, owner: r.roster_id,
        starts: starts.get(r.roster_id)?.get(p.id) || null };
    });
    teams.set(r.roster_id, { id: r.roster_id, name: ownerName(lg, r.roster_id), rosterSize: (r.players || []).length, players, picks: [], wins: r.settings.wins || 0, fpts: r.settings.fpts || 0 });
  }
  // strength (best lineup value) and record rank -> window: +1 strong contender ... -1 deep rebuild
  const lineup = t => {
    const by = pos => t.players.filter(p => p.pos === pos).map(p => p.value).sort((a, b) => b - a);
    const [q, rb, wr, te] = ['QB', 'RB', 'WR', 'TE'].map(by);
    const left = [...rb.slice(2), ...wr.slice(2), ...te.slice(1)].sort((a, b) => b - a).slice(0, flex);
    return [q[0] || 0, ...rb.slice(0, 2), ...wr.slice(0, 2), te[0] || 0, ...left].reduce((a, b) => a + b, 0);
  };
  const all = [...teams.values()];
  all.forEach(t => { t.strength = lineup(t); });
  const rank = (list, f) => new Map([...list].sort((a, b) => f(b) - f(a)).map((t, i) => [t.id, i + 1]));
  const rs = rank(all, t => t.strength), rr = rank(all, t => t.wins * 1e4 + t.fpts);
  const played = all.some(t => t.wins > 0);
  for (const t of all) {
    const avg = played ? (rs.get(t.id) + rr.get(t.id)) / 2 : rs.get(t.id);
    t.strengthRank = rs.get(t.id);
    t.window = all.length > 1 ? 1 - 2 * (avg - 1) / (all.length - 1) : 0;
  }
  // pick inventory: this class and the next two
  const weakest = [...all].sort((a, b) => a.strength - b.strength);
  for (const season of [y0, y0 + 1, y0 + 2]) {
    const tr = traded(season);
    for (let round = 1; round <= rounds; round++) for (const o of lg.rosters) {
      const owner = tr.get(`${round}:${o.roster_id}`) ?? o.roster_id;
      const slot = season === y0 ? order.slots.findIndex(s => s.rosterId === o.roster_id) + 1 : 0;
      if (season === y0 && model.isForfeited(y0, { round, original: ownerName(lg, o.roster_id) })) continue;   // forfeited: no longer exists
      teams.get(owner)?.picks.push({ type: 'pick', id: `k:${season}:${round}:${o.roster_id}`, season, round, orig: o.roster_id, origName: ownerName(lg, o.roster_id), slot, owner,
        weakRank: weakest.findIndex(t => t.id === o.roster_id) + 1 });
    }
  }
  const pool = new Map();
  for (const t of all) { for (const a of t.players) pool.set(a.id, a); for (const a of t.picks) pool.set(a.id, a); }
  for (const [pid, m] of market.players) {
    if (pool.has(`p:${pid}`) || !(m.value > 0)) continue;
    const sp = byId.get(pid);
    if (!sp) continue;
    pool.set(`p:${pid}`, { type: 'player', id: `p:${pid}`, pid, name: sp.name, pos: sp.pos, team: sp.team, age: sp.birth ? (Date.now() - Date.parse(sp.birth)) / 31557600000 : m.age ?? null, rookie: sp.rookieYear === lg.season, value: m.value, trend: m.trend ?? 0, owner: null, starts: null });
  }
  return (CTX = { lg, market, slots, maxRoster, y0, rounds, teams, pool, n: all.length, order });
}

/* ================= market value of one asset (before any team's view) ================= */

// Value curve of the current class by overall pick number, from the market's own pick prices.
function pickCurve(ctx) {
  const P = ctx.market.picks, y = ctx.y0, n = ctx.n;
  const pts = [];
  for (let r = 1; r <= ctx.rounds; r++) for (const [tier, mid] of [['E', 0.15], ['M', 0.45], ['L', 0.8]]) {
    const v = P.get(`${y}:${r}:${tier}`);
    if (v != null) pts.push([(r - 1) * n + 1 + mid * (n - 1), v]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  return k => {
    if (!pts.length) return 0;
    if (k <= pts[0][0]) return pts[0][1] * (1 + (pts[0][0] - k) * 0.03);
    for (let i = 1; i < pts.length; i++) if (k <= pts[i][0]) { const [x0, y0_] = pts[i - 1], [x1, y1] = pts[i]; return y0_ + (y1 - y0_) * (k - x0) / (x1 - x0); }
    return pts[pts.length - 1][1];
  };
}
// The prospect my board expects at each pick of the current class, valued by his devy price (scaled down) blended with the pick curve.
let BOARD = null;
function boardFor(ctx, S) {
  const key = `${ctx.y0}:${S.devy}`;
  if (BOARD?.key === key) return BOARD;
  let rows = [];
  try { rows = model.classInfo(ctx.y0).rows.filter(r => !r.drafted && r.weighted != null).sort((a, b) => b.weighted - a.weighted); } catch { /* class not built */ }
  const curve = pickCurve(ctx), devy = new Map((ctx.market.devy || []).map(d => [norm(d.name), d.value]));
  const vals = rows.map((r, i) => { const c = curve(i + 1), d = devy.get(norm(r.name)); return { name: r.name, pos: r.pos, value: d != null ? 0.5 * d * S.devy + 0.5 * c : c }; });
  BOARD = { key, rows: vals, curve, at: (k) => { const w = vals.slice(Math.max(0, k - 2), k + 1); return w.length ? w.reduce((a, b) => a + b.value, 0) / w.length : null; } };
  return BOARD;
}

// Expected overall slot (1 = first pick of the round) of a pick in a class after the current one, from the original team's current dynasty ranking.
export function estSlot(asset, S, ctx) {
  if (asset.type !== 'pick' || asset.season <= ctx.y0 || !asset.weakRank || S.futureEst === false) return null;
  const n = ctx.n, ahead = asset.season - ctx.y0, reg = ahead === 1 ? 0.4 : ahead === 2 ? 0.65 : 0.85, mid = (n + 1) / 2;
  return mid + (asset.weakRank - mid) * (1 - reg);
}
export function baseValue(asset, S, ctx) {
  if (asset.fixed != null) return asset.fixed;   // a past asset already valued by how it turned out
  if (asset.type === 'player') {
    let v = asset.value * (S[asset.pos] ?? 1) * (asset.rookie ? S.rookie : 1);
    if (S.trend && asset.value) v *= 1 + S.trend * clamp(asset.trend / asset.value, -0.15, 0.15);
    if (S.age && asset.age) v *= clamp(1 + S.age * (PRIME[asset.pos] - asset.age) * 0.04, 0.6, 1.4);
    return Math.max(0, v);
  }
  const P = ctx.market.picks, { season, round } = asset, y0 = ctx.y0;
  let v, why = '';
  if (season === y0 && asset.slot) {
    const third = Math.ceil(ctx.n / 3), tier = asset.slot <= third - 0 ? 'E' : asset.slot <= ctx.n - third ? 'M' : 'L';
    v = P.get(`${season}:${round}:${tier}`) ?? P.get(`${season}:${round}:G`) ?? 0;
    const k = (round - 1) * ctx.n + asset.slot, b = boardFor(ctx, S), bv = b.at(k);
    if (bv != null && S.board) { v = (1 - S.board) * v + S.board * bv; asset.proj = b.rows[k - 1]; }
  } else {
    const sy = asset.hist && season < y0 ? y0 : season;   // an already-used pick from a past trade is priced like this year's
    v = P.get(`${sy}:${round}:G`);
    for (let back = 1; v == null && back <= 6; back++) { const b = P.get(`${sy - back}:${round}:G`); if (b != null) v = b * Math.pow(0.9, back); }   // a class the market doesn't price yet: the nearest priced class, 10% less per year
    v = v ?? 0;
    if (season > y0 && !S.futureEst) {   // off: the old rough tiers by team strength
      const t = ((asset.weakRank || (ctx.n + 1) / 2) - 1) / Math.max(1, ctx.n - 1);
      v *= t < 0.34 ? 1.1 : t > 0.66 ? 0.9 : 1;
    } else if (season > y0) {
      // Later classes: the price is the class's average for that round, scaled by where the expected slot sits on the current class's pick-value curve.
      const n = ctx.n, slot = estSlot(asset, S, ctx) ?? (n + 1) / 2, curve = pickCurve(ctx);
      const k = (round - 1) * n + slot, avg = mean(Array.from({ length: n }, (_, i) => curve((round - 1) * n + i + 1)));
      if (avg > 0) v *= clamp(curve(k) / avg, 0.6, 1.6);
    }
  }
  v *= (round === 1 ? S.r1 : round === 2 ? S.r2 : S.r3) * Math.pow(S.future, Math.max(0, season - y0));
  return Math.max(0, v);
}

// Market value of one asset under the calculator's current settings (used by the My Team sheet to price picks).
export const assetEst = (asset, ctx) => estSlot(asset, settings(), ctx);
export const assetValue = (asset, ctx) => baseValue(asset, settings(), ctx);

/* ================= a team's own view of a deal ================= */

const eff = (v, S) => 5000 * Math.pow(Math.max(0, v) / 5000, S.star);
const fitW = (pos, rank, slots) => {
  if (pos === 'QB') return rank === 1 ? 1 : rank === 2 ? 0.45 : 0.2;
  if (pos === 'TE') return rank === 1 ? 1 : rank === 2 ? 0.7 : rank === 3 ? 0.35 : 0.2;
  const s = slots[pos];
  return rank <= Math.floor(s) ? 1 : rank <= s + 1.5 ? 0.65 : rank <= s + 3 ? 0.4 : 0.25;
};
const windowMult = (a, team, S) => {
  const w = team.window * S.window;
  if (a.type === 'pick') return 1 - 0.15 * w;
  if (a.rookie || (a.age != null && a.age <= 24)) return 1 - 0.1 * w;
  if (a.age != null && a.age >= 29) return 1 + 0.12 * w;
  return 1;
};

// One team's side of the deal: what it receives (`inc`) and what it sends (`out`), all valued from ITS point of view.
export function side(team, inc, out, S, ctx, { receiver = false, plain = false } = {}) {
  const use = !plain && S.context;
  const outIds = new Set(out.map(a => a.id));
  const incIds = new Set(inc.map(a => a.id));
  const kept = team.players.filter(p => !outIds.has(p.id) && !incIds.has(p.id));
  const keptBase = kept.map(p => ({ p, v: baseValue(p, S, ctx) }));
  const incP = inc.filter(a => a.type === 'player').map(a => ({ a, v: baseValue(a, S, ctx) }));
  const notes = new Map();
  const recv = inc.map(a => {
    let v = baseValue(a, S, ctx), n = [];
    if (use && a.type === 'player') {
      const rank = 1 + keptBase.filter(k => k.p.pos === a.pos && k.v > v).length + incP.filter(k => k.a !== a && k.a.pos === a.pos && k.v > v).length;
      const f = fitW(a.pos, rank, ctx.slots);
      if (f < 1) { v *= 1 + S.need * (f - 1); n.push(`would be his ${rank === 1 ? '' : ord(rank) + ' '}${a.pos}${rank > Math.ceil(ctx.slots[a.pos]) ? ' (bench)' : ''}: ×${(1 + S.need * (f - 1)).toFixed(2)} fit`); }
    }
    if (use) { const m = windowMult(a, team, S); if (Math.abs(m - 1) > 0.005) { v *= m; n.push(`${team.window > 0 ? 'contender' : 'rebuilder'}: ×${m.toFixed(2)}`); } }
    notes.set(a.id, n);
    return { a, v, n };
  });
  const sent = out.map(a => {
    let v = baseValue(a, S, ctx), n = [];
    if (use) { const m = windowMult(a, team, S); if (Math.abs(m - 1) > 0.005) { v *= m; n.push(`${team.window > 0 ? 'contender' : 'rebuilder'}: ×${m.toFixed(2)}`); } }
    if (use && receiver && S.crucialOn && a.type === 'player' && S.crucial && a.owner === team.id) {
      const peers = [...kept.filter(p => p.pos === a.pos).map(p => baseValue(p, S, ctx)), ...incP.filter(k => k.a.pos === a.pos).map(k => k.v)].sort((x, y) => y - x);
      const rankAmong = 1 + team.players.filter(p => p.pos === a.pos && p.id !== a.id && baseValue(p, S, ctx) > baseValue(a, S, ctx)).length;
      let crucial = 0, why = '';
      if (a.pos === 'QB' && !peers.length) { crucial = 1; why = 'their only QB'; }
      else if (rankAmong <= Math.ceil(ctx.slots[a.pos])) {
        const rep = peers[Math.max(0, Math.floor(ctx.slots[a.pos]) - 1)] ?? 0;   // who steps into his lineup spot
        const gap = clamp((baseValue(a, S, ctx) - rep) / Math.max(1, baseValue(a, S, ctx)), 0, 1);
        const share = a.starts && a.starts.healthy >= 3 ? a.starts.started / a.starts.healthy : 0.5;
        crucial = 0.55 * gap + 0.45 * share;
        why = `starts ${a.starts && a.starts.healthy >= 3 ? `${a.starts.started} of ${a.starts.healthy} healthy weeks` : 'for them'}, ${Math.round(gap * 100)}% better than the next man`;
      }
      if (crucial > 0.05) { const prem = 0.15 * S.crucial * crucial; v *= 1 + prem; n.push(`crucial to them (${why}): +${Math.round(prem * 100)}%`); }
    }
    notes.set(a.id, n);
    return { a, v, n };
  });
  const weigh = list => { let step = 0; return list.map(x => ({ ...x, e: eff(x.v, S) })).sort((x, y) => y.e - x.e).map(x => { const w = Math.pow(S.decay, step); step += x.a.type === 'pick' ? 0.5 : 1; return { ...x, w, c: x.e * w }; }); };
  const R = weigh(recv), O = weigh(sent);
  const inN = inc.filter(a => a.type === 'player').length, outN = out.filter(a => a.type === 'player').length;
  const drops = use ? Math.max(0, inN - outN - (ctx.maxRoster - team.rosterSize)) : 0;
  const dropped = keptBase.filter(k => k.p.pos).sort((a, b) => a.v - b.v).slice(0, drops);
  const dropCost = dropped.reduce((a, k) => a + eff(k.v, S), 0) * S.spotTax;
  const recvTotal = R.reduce((a, x) => a + x.c, 0), sentTotal = O.reduce((a, x) => a + x.c, 0);
  const gain = (recvTotal - dropCost - sentTotal) / Math.max(sentTotal, 800);
  const depthLoss = R.reduce((a, x) => a + x.e - x.c, 0);
  return { R, O, depthLoss, recvTotal, sentTotal, dropCost, dropped: dropped.map(k => k.p), drops, gain, extra: inN - outN };
}

// Three or four teams: every asset goes to one named team (default: the next team around the table); each team is valued on its own view
// and all of them have to come out ahead.
function evaluateMulti(deal, S, ctx) {
  const keys = tkeys(deal);
  const ts = keys.map(k => ({ k, team: ctx.teams.get(deal[k.toLowerCase()]), assets: (deal[k] || []).map(x => lookup(x, ctx)).filter(Boolean), inc: [] }));
  if (ts.some(t => !t.team)) return null;
  const destOf = (t, a) => { const w = deal.dest?.[a.id]; return w && w !== t.k && keys.includes(w) ? w : keys[(keys.indexOf(t.k) + 1) % keys.length]; };
  for (const t of ts) for (const a of t.assets) { const d = destOf(t, a); a.dest = d; ts.find(x => x.k === d).inc.push(a); }
  for (const t of ts) t.s = side(t.team, t.inc, t.assets, S, ctx);
  const lg = g => 1 / (1 + Math.exp(-(g - S.margin / 2) / 0.12));
  const blockedFor = ts.find(t => t.s.extra >= S.maxGap);
  const total = ts.reduce((a, t) => a + t.assets.length, 0);
  const p = Math.min(...ts.map(t => lg(t.s.gain)));
  const worst = [...ts].sort((a, b) => a.s.gain - b.s.gain)[0], best = [...ts].sort((a, b) => b.s.gain - a.s.gain)[0];
  const byKey = Object.fromEntries(ts.map(t => [t.k, t.s]));
  return { multi: true, mutual: true, ts, byKey, accept: !total || ts.some(t => !t.assets.length && !t.inc.length) ? null : blockedFor ? Math.min(p, 0.04) : p,
    blocked: !!blockedFor, blockedTeam: blockedFor?.team || null, recvTeam: worst.team, sendTeam: best.team, recv: worst.s, send: best.s,
    market: Object.fromEntries(ts.map(t => [t.k, t.assets.reduce((a, x) => a + baseValue(x, S, ctx), 0)])) };
}

export function evaluate(deal, S, ctx) {
  if (tkeys(deal).length > 2) return evaluateMulti(deal, S, ctx);
  const A = ctx.teams.get(deal.a), B = ctx.teams.get(deal.b);
  if (!A || !B) return null;
  const give = id => (id === deal.a ? deal.A : deal.B).map(x => lookup(x, ctx)).filter(Boolean);
  const gA = give(deal.a), gB = give(deal.b);
  const mutual = deal.sender === 'M';
  let recvIsB = deal.sender === 'A';
  const sa = side(A, gB, gA, S, ctx, { receiver: mutual ? false : !recvIsB }), sb = side(B, gA, gB, S, ctx, { receiver: mutual ? false : recvIsB });
  if (mutual) recvIsB = sb.gain < sa.gain;   // the side that needs more convincing plays the "receiver"
  const recv = recvIsB ? sb : sa, send = recvIsB ? sa : sb;
  const blockedFor = [sa, sb].find(x => x.extra >= S.maxGap);
  const lg = g => 1 / (1 + Math.exp(-(g - (mutual ? S.margin / 2 : S.margin)) / 0.12));
  const p = mutual ? Math.min(lg(sa.gain), lg(sb.gain)) : lg(recv.gain);
  const accept = !(gA.length + gB.length) || !gA.length || !gB.length ? null : blockedFor ? Math.min(p, 0.04) : p;
  return { mutual, byKey: { A: sa, B: sb }, A, B, gA, gB, sa, sb, recvTeam: recvIsB ? B : A, sendTeam: recvIsB ? A : B, recv, send, accept, blocked: !!blockedFor, blockedTeam: blockedFor === sa ? A : blockedFor === sb ? B : null,
    market: { a: gA.reduce((t, x) => t + baseValue(x, S, ctx), 0), b: gB.reduce((t, x) => t + baseValue(x, S, ctx), 0) } };
}

export function lookup(id, ctx) {
  return ctx.pool.get(id) || null;
}

// Packages the sender could add to get the receiver to a yes: the cheapest one, two or three assets (by raw market cost)
// that make it a realistic deal for the receiver and don't leave the sender badly short.
export function suggestions(deal, S, ctx) {
  const ev = evaluate(deal, S, ctx);
  if (!ev || ev.multi || ev.accept == null || ev.accept >= 0.6) return [];
  const sender = ev.sendTeam, key = sender.id === deal.a ? 'A' : 'B';
  const taken = new Set([...deal.A, ...deal.B]);
  const pool = [...sender.players, ...sender.picks].filter(c => !taken.has(c.id)).map(c => ({ c, v: baseValue(c, S, ctx) })).filter(x => x.v >= 250).sort((x, y) => y.v - x.v).slice(0, 22);
  const found = [];
  const test = combo => {
    if (found.some(f => f.ids.every(i => combo.some(x => x.c.id === i)))) return;   // a smaller package already works
    const e = evaluate({ ...deal, [key]: [...deal[key], ...combo.map(x => x.c.id)] }, S, ctx);
    if (e.accept >= 0.6 && !e.blocked && e.send.gain > -0.45) found.push({ ids: combo.map(x => x.c.id), assets: combo.map(x => x.c), accept: e.accept, cost: combo.reduce((a, x) => a + x.v, 0), senderGain: e.send.gain });
  };
  for (let n = 1; n <= 3 && found.length < 4; n++) {
    const go = (start, combo) => {
      if (combo.length === n) return test(combo);
      for (let i = start; i < pool.length; i++) go(i + 1, [...combo, pool[i]]);
    };
    go(0, []);
  }
  return found.sort((a, b) => a.cost - b.cost).slice(0, 4);
}

/* ================= panel ================= */

const KEYS = ['A', 'B', 'C', 'D'];
const tkeys = d => KEYS.filter(k => d[k.toLowerCase()] != null);
const deal0 = () => ({ a: model.myTeam() || [...CTX.teams.keys()][0], b: null, sender: 'M', A: [], B: [] });
const getDeal = () => {
  let d = store.get(['trade', 'deal']);
  if (!d || !CTX.teams.has(d.a) || (d.b != null && !CTX.teams.has(d.b)) || tkeys(d).some(k => !CTX.teams.has(d[k.toLowerCase()]))) d = deal0();
  if (d.b == null || d.b === d.a) d.b = [...CTX.teams.keys()].find(id => id !== d.a);
  return d;
};
const saveDeal = d => store.set(['trade', 'deal'], d);
const fmt = v => Math.round(v).toLocaleString('en-US');
const pctTxt = v => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}%`;

function assetLabel(a, S, ctx) {
  if (a.type === 'player') return `${esc(a.name)} <span class="tp">${a.pos}${a.age ? ` · ${a.age.toFixed(0)}` : ''}${a.rookie ? ' · R' : ''}</span>`;
  const slot = a.season === ctx.y0 && a.slot ? `${a.round}.${String(a.slot).padStart(2, '0')}` : `${ord(a.round)} round`;
  const via = a.orig !== a.owner ? ` <span class="tp">via ${esc(a.origName)}</span>` : '';
  const proj = a.proj ? ` <span class="tp">→ ${esc(a.proj.name)} ${a.proj.pos}</span>` : '';
  const es = estSlot(a, S, ctx), est = es ? ` <span class="tp">~${a.round}.${String(Math.round(es)).padStart(2, '0')} est.</span>` : '';
  return `${a.season} ${slot}${est}${via}${proj}`;
}

const LOGO = { WAS: 'wsh' };
const teamLogo = t => (t ? `https://a.espncdn.com/i/teamlogos/nfl/500/${(LOGO[t] || t).toLowerCase()}.png` : '');
const POS_CLR = { QB: '#fce8e6;color:#a50e0e', RB: '#e6f4ea;color:#137333', WR: '#e8f0fe;color:#1967d2', TE: '#fef7e0;color:#b06000' };
const imgHide = ' onerror="this.style.visibility=\'hidden\'"';

let PID = null, PIDSRC = null;
const espnOf = pid => { if (PIDSRC !== state.players) { PIDSRC = state.players; PID = new Map(state.players.map(p => [p.id, p.espnId])); } return PID.get(pid) || CTX?.market.players.get(pid)?.espnId || ''; };
// One asset as a card: photo, name and position, team logo, age, role, games started and 30-day trend (or a pick and the prospect it buys).
// The add-box list and the chosen asset in the deal both use it, so they look alike.
function assetInfo(a, ctx) {
  const since = a.hist && a.type === 'player' && a.rec && a.rec.sinceGp >= 1 ? ` · ${Math.round(a.rec.sincePts)} pts since (${(a.rec.sincePts / a.rec.sinceGp).toFixed(1)}/g)` : a.hist && a.type === 'player' && a.rec ? ' · no games since' : '';
  const at = a.hist ? since : settings().anyRoster ? ` · ${a.owner != null ? 'on ' + esc(ctx.teams.get(a.owner)?.name || '') : 'no roster'}` : '';
  if (a.type === 'player') {
    const started = a.starts && a.starts.healthy >= 3 ? `started ${a.starts.started}/${a.starts.healthy}` : '';
    const trend = a.trend ? `<span class="${a.trend > 0 ? 'up' : 'dn'}">${a.trend > 0 ? '▲' : '▼'}${Math.abs(Math.round(a.trend))} 30d</span>` : '';
    const id = espnOf(a.pid);
    return `${id ? `<img class="tph" loading="lazy" alt="" data-id="${id}" data-order="nfl,college-football" data-step="0" src="https://a.espncdn.com/i/headshots/nfl/players/full/${id}.png">` : '<span class="tph"></span>'}
      <span class="tinfo"><span class="tn">${esc(a.name)} <span class="tpos" style="background:${POS_CLR[a.pos] || '#eee'}">${a.pos}</span></span>
      <span class="ts">${a.team ? `<img class="tlg" alt=""${imgHide} src="${teamLogo(a.team)}">${esc(a.team)}` : 'Free agent'}${a.age ? ` · ${a.age.toFixed(0)} yrs` : ''}${a.rookie ? ' · rookie' : ''}${started ? ` · ${started}` : ''}${at} ${trend}</span></span>`;
  }
  const label = a.pickLabel || (a.season === ctx.y0 && a.slot ? `${a.round}.${String(a.slot).padStart(2, '0')}` : ord(a.round));
  return `<span class="tph tpk">${label}</span>
    <span class="tinfo"><span class="tn">${a.season} ${a.pickLabel || (a.season === ctx.y0 && a.slot ? label : ord(a.round) + ' round')}</span>
    <span class="ts">${a.orig !== a.owner ? `via ${esc(a.origName)}` : 'own pick'}${estSlot(a, settings(), ctx) ? ` · expected ~${a.round}.${String(Math.round(estSlot(a, settings(), ctx))).padStart(2, '0')}` : ''}${at}${a.drafted ? ` · drafted <b>${esc(a.drafted.name)}</b> <span class="tpos" style="background:${POS_CLR[a.drafted.pos] || '#eee'}">${a.drafted.pos}</span>` : ''}${a.proj ? ` · board: ${esc(a.proj.name)} <span class="tpos" style="background:${POS_CLR[a.proj.pos] || '#eee'}">${a.proj.pos}</span>` : ''}</span></span>`;
}

// Everything a team could still put in the deal, with the numbers to choose by.
function comboItems(team, deal, S, ctx) {
  const used = new Set(tkeys(deal).flatMap(k => deal[k]));
  const items = [];
  const every = S.anyRoster ? [...ctx.pool.values()] : [...team.players, ...team.picks];
  for (const a of every.filter(x => x.type === 'player')) if (!used.has(a.id)) items.push({ id: a.id, group: 'Players', value: baseValue(a, S, ctx), text: `${a.name} ${a.pos} ${a.team || ''}`.toLowerCase(), html: assetInfo(a, ctx) });
  for (const a of every.filter(x => x.type === 'pick')) {
    if (used.has(a.id)) continue;
    const v = baseValue(a, S, ctx), label = a.season === ctx.y0 && a.slot ? `${a.round}.${String(a.slot).padStart(2, '0')}` : ord(a.round);
    items.push({ id: a.id, group: 'Picks', value: v, text: `${a.season} ${label} ${a.origName} pick ${a.proj?.name || ''}`.toLowerCase(), html: assetInfo(a, ctx) });
  }
  const top = Math.max(1, ...items.map(i => i.value));
  return items.map(i => ({ ...i, bar: i.value / top }));
}
const optHtml = (i, n, hi) => `<div class="topt${n === hi ? ' on' : ''}" data-id="${i.id}" data-n="${n}">${i.html}<span class="tval">${fmt(i.value)}<i style="width:${Math.round(i.bar * 100)}%"></i></span></div>`;
function dropHtml(items, hi) {
  let out = '', last = '';
  items.forEach((i, n) => { if (i.group !== last) { out += `<div class="tgrp">${i.group}</div>`; last = i.group; } out += optHtml(i, n, hi); });
  return out || '<div class="tnone">Nothing matches</div>';
}

function sideHtml(key, deal, ev, S, ctx) {
  const keys = tkeys(deal), multi = keys.length > 2, id = deal[key.toLowerCase()], team = ctx.teams.get(id), ids = deal[key], role = deal.sender === 'M' || multi ? 'TEAM ' + (keys.indexOf(key) + 1) : (deal.sender === key) ? 'SENDER' : 'RECEIVER';
  const mine = ev?.byKey?.[key];
  const list = ids.map(i => lookup(i, ctx)).filter(Boolean);
  const rows = list.map(a => {
    const x = mine?.O.find(o => o.a === a);
    const dest = multi ? `<select class="tdest" data-dest="${a.id}" title="Who gets this">${keys.filter(k => k !== key).map(k => `<option value="${k}"${(ev?.ts?.find(t => t.k === key)?.assets.find(z => z.id === a.id)?.dest) === k ? ' selected' : ''}>→ ${esc(ctx.teams.get(deal[k.toLowerCase()])?.name || k)}</option>`).join('')}</select>` : '';
    return `<li><button class="rm" data-rm="${a.id}" title="Remove">×</button><span class="tcard">${assetInfo(a, ctx)}</span><span class="vv" title="${esc(['Market value ' + fmt(baseValue(a, S, ctx)), ...(x?.n || [])].join(' · '))}">${fmt(baseValue(a, S, ctx))}${x && Math.abs(x.v - baseValue(a, S, ctx)) > 5 ? `<span class="tv"> → ${fmt(x.v)} to them</span>` : ''}</span>${dest}</li>`;
  }).join('');
  return `<section class="tside" data-key="${key}">
    <header><span class="role ${role === 'SENDER' ? 'snd' : 'rcv'}">${role}</span>${key > 'B' ? `<button class="rmteam" data-rmteam="${key}" title="Remove this team">×</button>` : ''}
      <select class="tteam" data-team="${key}">${[...ctx.teams.values()].map(t => `<option value="${t.id}"${t.id === id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <span class="tmeta" title="Window: dynasty lineup value (ranked among the league) and record. Contenders pay up for proven players and discount picks; rebuilders do the reverse.">${team.window > 0.25 ? 'Contender' : team.window < -0.25 ? 'Rebuilder' : 'Middle'} · #${team.strengthRank} in dynasty value · ${team.rosterSize}/${ctx.maxRoster} roster</span></header>
    <p class="tgive">${esc(team.name)} sends</p>
    <ul>${rows || '<li class="empty">Nothing yet</li>'}</ul>
    <div class="tcombo" data-add="${key}"><input class="tin" type="text" placeholder="+ Add a player or pick…" autocomplete="off" spellcheck="false"><div class="tdrop" hidden></div></div>
    <p class="ttot">${fmt(list.reduce((a, x) => a + baseValue(x, S, ctx), 0))} market value</p>
  </section>`;
}

function verdictMulti(deal, ev, S, ctx) {
  if (ev.accept == null) return `<div class="tverd"><p class="tbig">Add assets to the deal</p><p class="tsub">Every team needs to send or receive something. Use the “→ team” menu on each asset to say who gets it.</p></div>`;
  const pc = Math.round(ev.accept * 100), lvl = pc >= 70 ? 'yes' : pc >= 40 ? 'maybe' : 'no';
  const word = ev.blocked ? 'Not a realistic offer' : pc >= 70 ? 'Likely accepted' : pc >= 40 ? 'Could go either way' : 'Likely declined';
  const tot = Object.values(ev.market).reduce((a, b) => a + b, 0) || 1;
  const lines = ev.ts.map(t => `<li><b>${esc(t.team.name)}</b> gets ${t.inc.length ? esc(t.inc.map(a => a.name || `${a.season} ${ord(a.round)}`).join(', ')) : 'nothing'}: values it at ${fmt(t.s.recvTotal)}, what it gives at ${fmt(t.s.sentTotal)} → <b class="${t.s.gain >= 0 ? 'up' : 'dn'}">${pctTxt(t.s.gain)}</b></li>`).join('');
  const warn = ev.blocked ? `<p class="twarn">${esc(ev.blockedTeam.name)} would take on too many players for its roster.</p>` : '';
  return `<div class="tverd ${lvl}"><p class="tbig">${word}</p><div class="tmeter"><i style="width:${pc}%"></i></div>
    <p class="tsub">${pc}% chance all ${ev.ts.length} teams say yes. Each needs to come out ${(S.margin * 50).toFixed(1).replace('.0', '')}% ahead; ${esc(ev.recvTeam.name)} is the hardest sell.</p>
    <div class="tfair">${ev.ts.map((t, i) => `<span class="${i ? 'r' : ''}" style="flex:${ev.market[t.k] / tot}">${esc(t.team.name)} sends ${fmt(ev.market[t.k])}</span>`).join('')}</div>
    <ul class="tlines">${lines}</ul>${warn}</div>`;
}

function verdictHtml(deal, ev, S, ctx) {
  if (!ev) return '';
  if (ev.multi) return verdictMulti(deal, ev, S, ctx);
  const sendKey = deal.sender, rcvKey = sendKey === 'A' ? 'B' : 'A';
  if (ev.accept == null) return `<div class="tverd"><p class="tbig">Add assets to both sides</p><p class="tsub">Each side needs at least one player or pick to evaluate a deal.</p></div>`;
  const pc = Math.round(ev.accept * 100);
  const lvl = pc >= 70 ? 'yes' : pc >= 40 ? 'maybe' : 'no';
  const word = ev.blocked ? 'Not a realistic offer' : pc >= 70 ? 'Likely accepted' : pc >= 40 ? 'Could go either way' : 'Likely declined';
  const mA = ev.market.a, mB = ev.market.b, tot = (mA + mB) || 1;
  const fair = Math.abs(mA - mB) / Math.max(mA, mB, 1);
  const line = (who, s, isRecv) => `<li><b>${esc(who.name)}</b>${ev.mutual ? '' : isRecv ? ' (receiving)' : ' (sending)'}: values what it gets at ${fmt(s.recvTotal)}${s.dropCost ? `, minus ${fmt(s.dropCost)} to cut ${esc(s.dropped.map(p => p.name).join(', '))}` : ''}, and what it gives at ${fmt(s.sentTotal)} → <b class="${s.gain >= 0 ? 'up' : 'dn'}">${pctTxt(s.gain)}</b> by their own valuation</li>`;
  const warn = [];
  if (ev.blocked) warn.push(`${esc(ev.blockedTeam.name)} would take on ${ev.blockedTeam.id === deal.a ? ev.sa.extra : ev.sb.extra} more players than it sends. Nobody has roster room for that, so the values don't matter: consolidate into fewer, better pieces.`);
  for (const s of [ev.sa, ev.sb]) if (s.drops && !ev.blocked) warn.push(`${esc((s === ev.sa ? ev.A : ev.B).name)} would have to cut ${esc(s.dropped.map(p => p.name).join(', '))} to make room.`);
  for (const [who, ids] of [[ev.A, deal.A], [ev.B, deal.B]]) for (const i of ids) { const a = lookup(i, ctx); if (a?.type === 'pick' && a.round === 1 && a.season > ctx.y0 && a.orig === who.id) warn.push(`${esc(who.name)} is trading its own ${a.season} 1st: ${ruleLink('10.e')} needs a deposit of ⅛ of that season's buy-in before approval (once buy-ins start).`); }
  if (!ev.mutual && ev.send.gain < -0.12) warn.push(`${esc(ev.sendTeam.name)} gives up more than it gets by its own valuation (${pctTxt(ev.send.gain)}).`);
  return `<div class="tverd ${lvl}">
    <p class="tbig">${word}${S.context ? '' : ' <span class="tsub">(team context off)</span>'}</p>
    <div class="tmeter" title="Chance ${esc(ev.recvTeam.name)} says yes"><i style="width:${pc}%"></i></div>
    <p class="tsub">${ev.mutual ? `${pc}% chance both teams say yes. Each needs to come out ${(S.margin * 50).toFixed(1).replace('.0', '')}% ahead; ${esc(ev.recvTeam.name)} is the harder sell.` : `${pc}% chance ${esc(ev.recvTeam.name)} accepts. They need to come out ${(S.margin * 100).toFixed(0)}% ahead.`}</p>
    <div class="tfair"><span style="flex:${mA / tot}">${esc(ev.A.name)} ${fmt(mA)}</span><span class="r" style="flex:${mB / tot}">${esc(ev.B.name)} ${fmt(mB)}</span></div>
    <p class="tsub">Raw market: ${fair < 0.06 ? 'even' : `${esc(mA > mB ? ev.A.name : ev.B.name)} sends ${(fair * 100).toFixed(0)}% more`}</p>
    <ul class="tlines">${line(ev.sendTeam, ev.send, false)}${line(ev.recvTeam, ev.recv, true)}</ul>
    ${reasonHtml(ev, pc)}
    ${warn.map(w => `<p class="twarn">${w}</p>`).join('')}
  </div>`;
}

// The receiver's main reasons for hesitating, in plain words.
function reasonHtml(ev, pc) {
  if (pc >= 70) return '';
  const r = ev.recv, out = [];
  const crucial = r.O.filter(x => x.n.some(t => t.startsWith('crucial')));
  for (const x of crucial) out.push(`${esc(x.a.name)} is crucial to ${esc(ev.recvTeam.name)} (${esc(x.n.find(t => t.startsWith('crucial')).replace(/^crucial to them \((.*)\): (.*)$/, '$1; $2 on his price'))})`);
  if (r.R.length > 1 && r.depthLoss > 0.05 * (r.recvTotal + r.depthLoss)) out.push(`${r.R.length} incoming pieces are discounted by ${fmt(r.depthLoss)} in total: each extra piece counts for less than the one before`);
  const bench = r.R.filter(x => x.n.some(t => /bench|fit/.test(t)));
  if (bench.length) out.push(`${bench.map(x => esc(x.a.name)).join(', ')} wouldn't start for ${esc(ev.recvTeam.name)}`);
  return out.length ? `<p class="tsub"><b>Why ${esc(ev.recvTeam.name)} hesitates:</b> ${out.join('; ')}.</p>` : '';
}

function whyHtml(ev) {
  if (!ev) return '';
  const rows = [];
  for (const [who, s] of ev.multi ? ev.ts.map(t => [t.team, t.s]) : [[ev.A, ev.sa], [ev.B, ev.sb]]) for (const x of [...s.R, ...s.O]) if (x.n.length) rows.push(`<li><b>${esc(who.name)}</b>: ${esc(x.a.name || `${x.a.season} ${ord(x.a.round)}`)} — ${esc(x.n.join('; '))}</li>`);
  return rows.length ? `<details class="twhy"><summary>Why the numbers moved (${rows.length})</summary><ul>${rows.join('')}</ul></details>` : '';
}

function sliderHtml(S) {
  const groups = [...new Set(SETTINGS.map(s => s[7]))];
  return `<aside class="tset"><h3>Adjustments</h3>
    ${TOGGLES.map(([k, l]) => `<label class="ttog"><input type="checkbox" data-tog="${k}"${S[k] ? ' checked' : ''}> ${l}</label>`).join('')}
    ${groups.map(g => `<h4>${g}</h4>${SETTINGS.filter(s => s[7] === g).map(([k, label, min, max, step, def, help]) => `<label class="tsl" title="${esc(help)}"><span>${label}</span><input type="range" data-s="${k}" min="${min}" max="${max}" step="${step}" value="${S[k]}"><output>${S[k] === def ? fmtS(S[k], step) : '<b>' + fmtS(S[k], step) + '</b>'}</output></label>`).join('')}`).join('')}
    <button class="treset" data-reset>Reset adjustments</button></aside>`;
}
const fmtS = (v, step) => (step >= 1 ? String(v) : Number(v).toFixed(step < 0.1 ? 2 : 2).replace(/0+$/, '').replace(/\.$/, ''));

export async function html() {
  const ctx = await buildContext(), S = settings(), deal = getDeal();
  const marketNote = ctx.market.live ? '' : '<p class="twarn">Market values could not be loaded. Values will be zero until FantasyCalc is reachable.</p>';
  const ev = evaluate(deal, S, ctx);
  return `<div class="trade">
    <div class="tmain">
      <div class="tbar">${tkeys(deal).length > 2 ? `<span>${tkeys(deal).length}-team trade</span>` : `<span>Offer</span>
        <label><input type="radio" name="snd" value="A"${deal.sender === 'A' ? ' checked' : ''}> ${esc(ctx.teams.get(deal.a).name)} sends</label>
        <label><input type="radio" name="snd" value="M"${deal.sender === 'M' ? ' checked' : ''}> Mutual</label>
        <label><input type="radio" name="snd" value="B"${deal.sender === 'B' ? ' checked' : ''}> ${esc(ctx.teams.get(deal.b).name)} sends</label>`}
        ${tkeys(deal).length < 4 ? '<button data-addteam>+ Add team</button>' : ''}
        <span class="grow"></span><button data-swap>⇄ Swap teams</button><button data-share>Copy share link</button><button data-clear>Clear</button></div>
      ${marketNote}
      <div class="tsides">${tkeys(deal).map(k => sideHtml(k, deal, ev, S, ctx)).join('')}</div>
      <div id="tresult">${verdictHtml(deal, ev, S, ctx)}${whyHtml(ev)}<div id="tsug"></div></div>
      <p class="tfoot">Values: FantasyCalc dynasty (1QB, PPR, ${ctx.n} teams)${ctx.market.devy.length ? ' + KeepTradeCut devy for prospects' : ''}. Hover an asset for its adjustments. Team valuations use the star-adjusted scale, so they differ from the raw totals.</p>
      ${histHtml(ctx, S)}
    </div>${sliderHtml(S)}</div>`;
}

/* ================= past trades (infinite scroll) ================= */

const HIST = { items: [], plan: null, done: false, busy: false, byId: null, stats: new Map() };
// What a player did around a trade, from season totals: points over a replacement-level starter.
const REPL = { QB: 15, RB: 8, WR: 8, TE: 6 }, PAR_VALUE = 22, PAR_CAP = 9000;
const parValue = par => clamp(par * PAR_VALUE, 0, PAR_CAP);
function histRecord(pid, pos, tr) {
  const repl = REPL[pos]; if (repl == null) return { since: 0, sincePts: 0, sinceGp: 0, elapsed: 0, before: null };
  const y0 = tr.lg.season, now = Number(state.nfl.season), wk = Number(state.nfl.week) || 18, leg = tr.t.leg || 1;
  let since = 0, sincePts = 0, sinceGp = 0, elapsed = 0;   // elapsed: NFL games that have gone by since the trade, played or missed
  for (let y = y0; y <= now; y++) {
    elapsed += y === y0 ? (y === now ? Math.max(0, wk - 1 - leg) : leg <= 1 ? 17 : Math.max(0, 17 - leg)) : y === now ? Math.max(0, wk - 1) : 17;
    const st = HIST.stats.get(y)?.get(String(pid)); if (!st) continue;
    const frac = y === y0 ? (y === now ? clamp((wk - leg) / Math.max(1, wk), 0, 1) : leg <= 1 ? 1 : clamp((18 - leg) / 18, 0, 1)) : 1;
    since += Math.max(0, (st.pts - repl * st.gp) * frac); sincePts += st.pts * frac; sinceGp += st.gp * frac;
  }
  const pr = HIST.stats.get(y0 - 1)?.get(String(pid));
  return { since, sincePts, sinceGp, elapsed, before: pr && pr.gp >= 4 ? Math.max(0, pr.pts - repl * pr.gp) : null };
}
// Today's value counts most, what the market had likely seen by then (the year before) a little, and what he did since a good deal.
// What he has done since only counts as far as there is a sample: its weight grows with games played (full at 25) and it is a per-season pace,
// so a trade from last week is judged on today's value and last year's production, not on zero games.
// Production is points over replacement per game that went by (games missed to injury or a release count as nothing), so a few good weeks
// before an injury or a cut cannot pass for a season, and a trade from last week has almost no say.
const sinceOf = rec => (rec && rec.elapsed >= 1 ? { v: parValue((rec.since / rec.elapsed) * 17), w: 0.35 * clamp(rec.elapsed / 25, 0, 1) } : { v: null, w: 0 });
const blend = (now, then, since, nowW = 0.5) => { const parts = [[nowW, now], [0.2, then], [since?.w || 0, since?.v ?? null]].filter(x => x[1] != null && x[0] > 0);
  if (!parts.length) return 0; return parts.reduce((a, [w, v]) => a + w * v, 0) / parts.reduce((a, [w]) => a + w, 0); };
const GRADES = [[0.30, 'A+'], [0.20, 'A'], [0.12, 'A-'], [0.07, 'B+'], [0.02, 'B'], [-0.02, 'B-'], [-0.07, 'C+'], [-0.12, 'C'], [-0.2, 'C-'], [-0.3, 'D']];
const gradeOf = g => (GRADES.find(([t]) => g >= t) || [0, 'F'])[1];

// Everything to fetch, newest first: one request per league and week.
function histPlan() {
  const plan = [];
  for (const lg of state.leagues) {
    const top = lg.league.status === 'complete' ? 18 : Math.max(1, lg.league.settings.leg || 1);
    for (let w = top; w >= 1; w--) plan.push({ lg, w });
  }
  return plan;
}
async function histMore(want = 6) {
  if (HIST.busy || HIST.done) return;
  HIST.busy = true;
  try {
    HIST.plan ||= histPlan();
    let got = 0;
    while (got < want && HIST.plan.length) {
      const batch = HIST.plan.splice(0, 4);
      const rows = await Promise.all(batch.map(b => sleeper(`/league/${b.lg.id}/transactions/${b.w}`).catch(() => []).then(r => (r || []).map(t => ({ t, lg: b.lg })))));
      const trades = rows.flat().filter(x => x.t.type === 'trade' && x.t.status === 'complete').sort((a, b) => b.t.created - a.t.created);
      const now = Number(state.nfl.season), need = new Set();
      for (const x of trades) for (let y = x.lg.season - 1; y <= now; y++) need.add(y);
      await Promise.all([...need].map(async y => { if (!HIST.stats.has(y)) HIST.stats.set(y, await loadStats(y).catch(() => new Map())); }));
      HIST.items.push(...trades); got += trades.length;
    }
    if (!HIST.plan.length) HIST.done = true;
  } finally { HIST.busy = false; }
}

function histAssets(tr, rid, ctx, S, mode) {
  const { t, lg } = tr;
  HIST.byId ||= new Map([...(state.players.extra || []), ...state.players].map(p => [p.id, p]));
  const player = pid => {
    const a = ctx.pool.get(`p:${pid}`);
    const sp = HIST.byId.get(String(pid));
    const asset = a ? { ...a, owner: null, hist: true } : { type: 'player', id: `p:${pid}`, pid: String(pid), name: sp?.name || `Player ${pid}`, pos: sp?.pos || '', team: sp?.team || null, age: null, rookie: false, value: 0, trend: 0, owner: null, hist: true };
    const r = histRecord(pid, asset.pos, tr);
    asset.rec = r; asset.inMkt = !!a;
    if (mode === 'context') { asset.value = blend(a ? asset.value : 0, r.before != null ? parValue(r.before) : null, sinceOf(r), a ? 0.5 : 0.25); asset.trend = 0; }   // no market price today (cut, retired, unrostered) still says something, but less than a live price
    return asset;
  };
  const drafted = d => {
    const dl = state.leagues.find(l => l.draft && Number(l.draft.season) === Number(d.season));
    const origOf = x => {   // the team whose draft slot it was (a finished draft keeps only user -> slot)
      const direct = dl.draft.slot_to_roster_id?.[x.draft_slot];
      if (direct != null) return direct;
      const user = Object.entries(dl.draft.draft_order || {}).find(([, sl]) => sl === x.draft_slot)?.[0];
      return dl.rosters.find(r => r.owner_id === user)?.roster_id;
    };
    const m = dl?.picks?.find(x => x.round === d.round && origOf(x) === d.roster_id);
    return m ? { label: `${m.round}.${String(m.draft_slot).padStart(2, '0')}`, pid: m.player_id, drafted: { name: [m.metadata?.first_name, m.metadata?.last_name].filter(Boolean).join(' ') || 'Unknown', pos: m.metadata?.position || '' } } : {};
  };
  const pick = d => { const a = pickBase(d); const dr = drafted(d); if (mode === 'context' && dr.pid) { const pv = baseValue(a, S, ctx), pl = player(dr.pid); a.fixed = blend(pl.inMkt === false ? 0 : pl.value, pv, sinceOf(pl.rec), pl.inMkt === false ? 0.25 : 0.5); } return a; };
  // A pick that has not been used yet is weighted by where it is expected to land: its real slot if the order is set, else the original team's current dynasty ranking.
  const pickBase = d => {
    const dr = drafted(d), live = !dr.drafted && ctx.pool.get(`k:${d.season}:${d.round}:${d.roster_id}`);
    return { type: 'pick', hist: true, ...(dr.drafted ? { drafted: dr.drafted, pickLabel: dr.label } : {}), id: `h:${d.season}:${d.round}:${d.roster_id}`, season: Number(d.season), round: d.round, slot: live ? live.slot : 0, orig: d.roster_id, origName: ownerName(lg, d.roster_id), owner: d.owner_id, weakRank: live ? live.weakRank : (dr.drafted ? Math.ceil(ctx.n / 2) : ctx.pool.get(`k:${ctx.y0}:1:${d.roster_id}`)?.weakRank || Math.ceil(ctx.n / 2)) };
  };
  const get = [...Object.entries(t.adds || {}).filter(([, r]) => r === rid).map(([pid]) => player(pid)), ...(t.draft_picks || []).filter(d => d.owner_id === rid).map(pick)];
  const give = [...Object.entries(t.drops || {}).filter(([, r]) => r === rid).map(([pid]) => player(pid)), ...(t.draft_picks || []).filter(d => d.previous_owner_id === rid).map(pick)];
  return { get, give };
}

const histMode = () => store.get(['trade', 'histMode'], 'market');
// Contextual grading uses the team as it stands now (lineup need, contender/rebuilder window) as a stand-in for the team then.
function histTeam(lg, rid, ctx) {
  const owner = lg.rosters.find(r => r.roster_id === rid)?.owner_id;
  const cur = current().rosters.find(r => r.owner_id === owner);
  const t = cur && ctx.teams.get(cur.roster_id);
  return t ? { ...t, rosterSize: 0 } : null;
}
function histCard(tr, ctx, S) {
  const { t, lg } = tr, plainTeam = { players: [], picks: [], rosterSize: 0, window: 0 }, mode = histMode();
  const cols = t.roster_ids.map(rid => {
    const { get, give } = histAssets(tr, rid, ctx, S, mode);
    const team = mode === 'context' ? histTeam(lg, rid, ctx) : null;
    const s = team ? side(team, get, give, S, ctx) : side(plainTeam, get, give, S, ctx, { plain: true });
    return { rid, get, give, s, grade: gradeOf(s.gain) };
  });
  if (cols.length < 2) return '';
  const tot = cols.reduce((a, c) => a + c.s.recvTotal, 0) || 1;
  const d = new Date(t.created);
  const col = c => `<div class="hside">
      <div class="hhead"><b>${esc(ownerName(lg, c.rid))}</b> gets <span class="hgrade g${c.grade[0]}" title="${pctTxt(c.s.gain)} by today's values">${c.grade}</span></div>
      <ul>${c.get.map(a => `<li><span class="tcard">${assetInfo(a, ctx)}</span><span class="vv">${fmt(baseValue(a, S, ctx))}</span></li>`).join('') || '<li class="tsub">Nothing</li>'}</ul>
      <div class="ttot">${fmt(c.s.recvTotal)} ${mode === 'context' ? 'to them' : 'value in'}</div></div>`;
  return `<div class="hcard"><div class="hmeta">${lg.season} · ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>
    <div class="hcols" style="--n:${Math.min(cols.length, 2)}">${cols.map(col).join('')}</div>
    <div class="tfair">${cols.map((c, i) => `<span class="${i ? 'r' : ''}" style="flex:${c.s.recvTotal / tot}">${esc(ownerName(lg, c.rid))} ${fmt(c.s.recvTotal)}</span>`).join('')}</div></div>`;
}

function histHtml(ctx, S) {
  return `<section class="thist"><h3>Past trades</h3><div class="tbar"><label><input type="radio" name="hmode" value="market"${histMode() === 'market' ? ' checked' : ''}> Market grade</label> <label><input type="radio" name="hmode" value="context"${histMode() === 'context' ? ' checked' : ''}> Contextual grade</label></div>
    <p class="tsub">${histMode() === 'market' ? "Today's market values, team context off: who won on value alone." : "Each team's own view: lineup fit and contender or rebuilder window (current roster as a stand-in for then), with value blended from today's market (50%), what the player had done the year before (20%) and, as games go by, his scoring per game since the trade (up to 35%, full weight after about 25 games; games missed count as nothing). A player with no market price today counts the market at half weight."} Market grade counts players who have left the league as zero; contextual grade values them by what they did.</p>
    <div id="hlist">${HIST.items.map(tr => histCard(tr, ctx, S)).join('')}</div>
    <div id="hsent" class="tsub">${HIST.done ? (HIST.items.length ? 'That is every trade.' : 'No trades yet.') : 'Loading more…'}</div></section>`;
}

let HOBS = null;
function histMount(root) {
  HOBS?.disconnect();
  const sent = root.querySelector('#hsent');
  if (!sent || HIST.done) return;
  const more = async () => {
    await histMore();
    if (!root.contains(sent)) return;
    const S = settings();
    root.querySelector('#hlist').insertAdjacentHTML('beforeend', HIST.items.slice(root.querySelectorAll('#hlist .hcard').length).map(tr => histCard(tr, CTX, S)).join(''));
    if (HIST.done) { sent.textContent = HIST.items.length ? 'That is every trade.' : 'No trades yet.'; HOBS?.disconnect(); }
    else { HOBS.unobserve(sent); HOBS.observe(sent); }
  };
  HOBS = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { root, rootMargin: '400px' });
  HOBS.observe(sent);
}

const MOUNTED = new WeakSet();
export function mount(root) {
  const rerender = async () => { const scroll = root.scrollTop; root.innerHTML = await html(); mount(root); root.scrollTop = scroll; };
  const renderResult = () => {
    const S = settings(), deal = getDeal(), ev = evaluate(deal, S, CTX);
    root.querySelector('#tresult').innerHTML = verdictHtml(deal, ev, S, CTX) + whyHtml(ev) + '<div id="tsug"></div>';
    root.querySelectorAll('.tside').forEach(el => { const k = el.dataset.key; el.querySelector('.ttot').textContent = `${fmt(deal[k].map(i => lookup(i, CTX)).filter(Boolean).reduce((a, x) => a + baseValue(x, S, CTX), 0))} market value`; });
    const sug = suggestions(deal, S, CTX);
    if (sug.length) root.querySelector('#tsug').innerHTML = `<p class="tsub">To get a yes, ${esc(ev.sendTeam.name)} could add (cheapest first):</p><div class="tsugs">${sug.map(s => `<button data-sug="${s.ids.join(',')}">+ ${s.assets.map(a => assetLabel(a, S, CTX)).join(' &amp; ')} <span class="tp">${Math.round(s.accept * 100)}% yes · ${fmt(s.cost)} market · leaves ${esc(ev.sendTeam.name)} at ${pctTxt(s.senderGain)}</span></button>`).join('')}</div>`;
    else if (ev?.accept != null && ev.accept < 0.6) root.querySelector('#tsug').innerHTML = `<p class="tsub">No package of up to 3 of ${esc(ev.sendTeam.name)}'s assets gets this to a realistic yes. Try asking for less or lowering the win margin.</p>`;
  };
  renderResult();
  histMount(root);
  if (MOUNTED.has(root)) return;   // listeners are delegated on the sheet and live across re-renders
  MOUNTED.add(root);
  const upd = fn => { const d = getDeal(); fn(d); saveDeal(d); rerender(); };
  const setS = (k, v) => store.set(['trade', 'settings'], { ...store.get(['trade', 'settings'], {}), [k]: v });
  root.addEventListener('change', e => {
    const t = e.target;
    if (t.matches('[data-dest]')) upd(d => { d.dest = { ...(d.dest || {}), [t.dataset.dest]: t.value }; });
    else if (t.matches('[data-team]')) upd(d => {
      const k = t.dataset.team, tk = k.toLowerCase(), keep = settings().anyRoster;
      const old = d[tk]; d[tk] = Number(t.value);
      if (!keep) d[k] = [];
      const clash = tkeys(d).find(o => o !== k && d[o.toLowerCase()] === d[tk]);
      if (clash) { const ck = clash.toLowerCase(); d[ck] = keep && old !== d[tk] ? old : [...CTX.teams.keys()].find(i => !tkeys(d).some(o => d[o.toLowerCase()] === i)); if (!keep) d[clash] = []; }
    });
    else if (t.name === 'hmode') { store.set(['trade', 'histMode'], t.value); const S = settings(); root.querySelector('#hlist').innerHTML = HIST.items.map(tr => histCard(tr, CTX, S)).join(''); const sub = root.querySelector('.thist > .tsub'); if (sub) sub.textContent = t.value === 'market' ? "Today's market values, team context off: who won on value alone. Market grade counts players who have left the league as zero; contextual grade values them by what they did." : "Each team's own view: lineup fit and contender or rebuilder window (current roster as a stand-in for then), with value blended from today's market (50%), what the player had done the year before (20%) and, as games go by, his scoring per game since the trade (up to 35%, full weight after about 25 games; games missed count as nothing). A player with no market price today counts the market at half weight. Market grade counts players who have left the league as zero; contextual grade values them by what they did."; }
    else if (t.name === 'snd') upd(d => { d.sender = t.value; });
    else if (t.matches('[data-tog]')) { setS(t.dataset.tog, t.checked); rerender(); }
    else if (t.matches('[data-s]')) { setS(t.dataset.s, Number(t.value)); BOARD = null; rerender(); }
  });
  root.addEventListener('input', e => {
    const t = e.target;
    if (!t.matches('[data-s]')) return;
    setS(t.dataset.s, Number(t.value)); BOARD = null;
    const def = DEF[t.dataset.s];
    t.nextElementSibling.innerHTML = Number(t.value) === def ? fmtS(Number(t.value), Number(t.step)) : `<b>${fmtS(Number(t.value), Number(t.step))}</b>`;
    renderResult();
  });
  // Searchable add-box: type to filter by name, team, position or pick; arrows and Enter work; sorted by market value.
  let cb = null;   // { key, items, hi }
  const shown = () => { const q = cb.input.value.trim().toLowerCase(), toks = q.split(/\s+/).filter(Boolean); return cb.all.filter(i => toks.every(t => i.text.includes(t))).sort((x, y) => (x.group === y.group ? 0 : x.group === 'Players' ? -1 : 1) || y.value - x.value).slice(0, 80); };
  const paint = () => { cb.items = shown(); cb.hi = Math.min(cb.hi, cb.items.length - 1); cb.drop.innerHTML = dropHtml(cb.items, cb.hi); cb.drop.hidden = false; cb.drop.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); };
  const close = () => { if (cb) cb.drop.hidden = true; cb = null; };
  const pickItem = id => { const key = cb.key; close(); upd(d => { d[key].push(id); }); };
  root.addEventListener('focusin', e => {
    const input = e.target.closest('.tin');
    if (!input) return;
    const box = input.parentElement, key = box.dataset.add, d = getDeal(), team = CTX.teams.get(d[key.toLowerCase()]);
    cb = { key, input, drop: box.querySelector('.tdrop'), all: comboItems(team, d, settings(), CTX), items: [], hi: 0 };
    paint();
  });
  root.addEventListener('input', e => { if (e.target.closest('.tin') && cb) { cb.hi = 0; paint(); } });
  root.addEventListener('keydown', e => {
    if (!cb || !e.target.closest('.tin')) return;
    if (e.key === 'ArrowDown') { cb.hi = Math.min(cb.items.length - 1, cb.hi + 1); paint(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { cb.hi = Math.max(0, cb.hi - 1); paint(); e.preventDefault(); }
    else if (e.key === 'Enter' && cb.items[cb.hi]) { pickItem(cb.items[cb.hi].id); e.preventDefault(); }
    else if (e.key === 'Escape') { cb.input.blur(); close(); }
  });
  root.addEventListener('mousedown', e => { const o = e.target.closest('.topt'); if (o && cb) { e.preventDefault(); pickItem(o.dataset.id); } });
  root.addEventListener('focusout', e => { const input = e.target.closest('.tin'); if (input) setTimeout(() => { if (cb && cb.input === input) close(); }, 120); });
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('addteam' in b.dataset) upd(d => { const k = KEYS.find(x => d[x.toLowerCase()] == null); if (!k) return; d[k.toLowerCase()] = [...CTX.teams.keys()].find(i => !tkeys(d).some(o => d[o.toLowerCase()] === i)); d[k] = []; d.sender = 'M'; });
    else if (b.dataset.rmteam) upd(d => { const k = b.dataset.rmteam; d[k.toLowerCase()] = null; d[k] = []; if (k === 'C' && d.d != null) { d.c = d.d; d.C = d.D; d.d = null; d.D = []; } d.dest = {}; });
    else if (b.dataset.rm) upd(d => { for (const k of KEYS) if (d[k]) d[k] = d[k].filter(i => i !== b.dataset.rm); if (d.dest) delete d.dest[b.dataset.rm]; });
    else if (b.dataset.sug) upd(d => { const ev = evaluate(d, settings(), CTX); d[ev.sendTeam.id === d.a ? 'A' : 'B'].push(...b.dataset.sug.split(',')); });
    else if ('swap' in b.dataset) upd(d => { [d.a, d.b] = [d.b, d.a]; [d.A, d.B] = [d.B, d.A]; d.sender = d.sender === 'A' ? 'B' : 'A'; });
    else if ('clear' in b.dataset) upd(d => { for (const k of KEYS) if (d[k]) d[k] = []; d.dest = {}; });
    else if ('reset' in b.dataset) { store.set(['trade', 'settings'], undefined); BOARD = null; rerender(); }
    else if ('share' in b.dataset) {
      const d = getDeal(), code = btoa(JSON.stringify([d.a, d.b, d.sender, d.A, d.B, store.get(['trade', 'settings'], {}), d.c ?? null, d.d ?? null, d.C || [], d.D || [], d.dest || {}]));
      const url = `${location.origin}${location.pathname}?trade=${encodeURIComponent(code)}#${location.hash.slice(1)}`;
      (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => { b.textContent = 'Link copied'; }, () => { prompt('Copy this link', url); });
    }
  });
}

// A shared link (?trade=…) loads its deal and adjustments once.
export function takeShared() {
  const code = new URLSearchParams(location.search).get('trade');
  if (!code) return;
  try {
    const [a, b, sender, A, B, s, c, d, C, D, dest] = JSON.parse(atob(code));
    store.set(['trade', 'deal'], { a, b, sender, A, B, ...(c != null ? { c, C: C || [] } : {}), ...(d != null ? { d, D: D || [] } : {}), dest: dest || {} });
    if (s && Object.keys(s).length) store.set(['trade', 'settings'], s);
  } catch { /* ignore a bad link */ }
  history.replaceState(null, '', location.pathname + location.hash);
}
