// "My Team": the selected team's roster as a stat sheet (dynasty value, age, 30-day move, this year's fantasy production, role),
// with a "Full league" view of the same table for every rostered player plus the free agents who have scored.
import * as trade from './trade.js';
import * as model from './model.js';
import { state, loadStats, loadStarts, ownerStyle, ownerName, teamNick } from './data.js';
import * as store from './store.js';
import { esc, withFace, withLogo, teamStyle } from './util.js';

const COLS = [['name', 'Player', 'l'], ['pos', 'Pos'], ['dteam', 'Dynasty team'], ['slot', 'Slot'], ['team', 'NFL'], ['age', 'Age'], ['value', 'Dynasty value'], ['rank', 'Overall rank'], ['prank', 'Pos rank'], ['trend', '30d Δ'],
  ['ppg', 'PPG ’26'], ['pts', 'Pts ’26'], ['gp', 'GP'], ['pprank', 'PPG pos rank'], ['started', 'Started'], ['ppg1', 'PPG ’25'], ['vpp', 'Value / PPG']];
const POS_ORDER = { QB: 0, RB: 1, WR: 2, TE: 3 };
let ST = { sort: 'value', dir: -1, pos: 'All', who: 'all', owner: '', q: '', limit: 150 };
const showPicks = () => store.get(['team', 'picks'], false);
const scope = () => (model.myTeam() ? store.get(['team', 'scope'], 'team') : 'league');
const FA = 'Free agent';
const ORD = n => ['', '1st', '2nd', '3rd', '4th', '5th'][n] || `${n}th`;
const f1 = v => (v == null || Number.isNaN(v) ? '' : v.toFixed(1));

async function load(ctx) {
  const lg = ctx.lg, season = Number(state.nfl.season);
  const [cur, prev, starts] = await Promise.all([loadStats(season), loadStats(season - 1), loadStarts(lg).catch(() => new Map())]);
  const espn = new Map(state.players.map(p => [p.id, p.espnId]));
  const slotOf = new Map();
  for (const R of lg.rosters) for (const id of R.players || []) slotOf.set(id, (R.starters || []).includes(id) ? 'Starter' : (R.reserve || []).includes(id) ? 'IR' : (R.taxi || []).includes(id) ? 'Taxi' : 'Bench');
  // overall / position rank among every priced player; the ppg rank among everyone with 3+ games at his position
  const all = [...ctx.pool.values()].filter(a => a.type === 'player' && a.value > 0).sort((a, b) => b.value - a.value);
  const rank = new Map(all.map((a, i) => [a.id, i + 1])), cnt = {}, prank = new Map(all.map(a => [a.id, (cnt[a.pos] = (cnt[a.pos] || 0) + 1)]));
  const ppgBy = {};
  for (const [id, s] of cur) { const pl = ctx.pool.get(`p:${id}`) || state.players.find(x => x.id === id); if (pl && s.gp >= 3) (ppgBy[pl.pos] ||= []).push(s.pts / s.gp); }
  for (const k in ppgBy) ppgBy[k].sort((a, b) => b - a);
  const mk = a => {
    const s = cur.get(a.pid), p = prev.get(a.pid), st = a.owner != null ? starts.get(a.owner)?.get(a.pid) : null, ppg = s?.gp ? s.pts / s.gp : null;
    return { ...a, espnId: espn.get(a.pid) || ctx.market.players.get(a.pid)?.espnId || '', slot: a.owner != null ? slotOf.get(a.pid) || 'Bench' : '', dteam: a.owner != null ? ctx.teams.get(a.owner).name : FA,
      rank: rank.get(a.id) ?? null, prank: prank.get(a.id) ?? null, ppg, pts: s?.pts ?? null, gp: s?.gp ?? null,
      pprank: ppg != null && s.gp >= 3 && ppgBy[a.pos] ? ppgBy[a.pos].filter(x => x > ppg).length + 1 : null,
      started: st && st.healthy >= 1 ? st.started / st.healthy : null, startedTxt: st ? `${st.started}/${st.healthy}` : '', ppg1: p?.gp ? p.pts / p.gp : null, vpp: ppg ? a.value / ppg : null };
  };
  const players = new Map([...ctx.pool.values()].filter(a => a.type === 'player' && /^(QB|RB|WR|TE)$/.test(a.pos)).map(a => [a.pid, mk(a)]));
  // free agents the market doesn't price but who have scored this year (waiver adds)
  for (const [pid, s] of cur) {
    if (players.has(pid) || !s.gp) continue;
    const pl = state.players.find(x => x.id === pid);
    if (!pl || !/^(QB|RB|WR|TE)$/.test(pl.pos)) continue;
    players.set(pid, mk({ type: 'player', id: `p:${pid}`, pid, name: pl.name, pos: pl.pos, team: pl.team, age: pl.birth ? (Date.now() - Date.parse(pl.birth)) / 31557600000 : null, rookie: false, value: 0, trend: 0, owner: null }));
  }
  const picksOf = rosterId => ctx.teams.get(rosterId).picks.map(a => ({ type: 'pick', id: a.id, name: `${a.season} ${a.season === ctx.y0 && a.slot ? `${a.round}.${String(a.slot).padStart(2, '0')}` : ORD(a.round)}${trade.assetEst(a, ctx) ? ` ~${a.round}.${String(Math.round(trade.assetEst(a, ctx))).padStart(2, '0')} est.` : ''}${a.orig !== rosterId ? ` (${a.origName})` : ''}`, pos: 'PICK', slot: 'Pick', value: trade.assetValue(a, ctx), trend: 0, dteam: ctx.teams.get(rosterId).name }));
  return { ctx, players: [...players.values()], picksOf };
}

let CUR = null;
const cell = (r, k) => {
  switch (k) {
    case 'name': if (r.type === 'pick') return `<td class="nm l" style="white-space:nowrap">${withFace(esc(r.name), '', true, true)}</td>`; return `<td class="nm l" style="white-space:nowrap">${withFace(esc(r.name) + (r.rookie ? ' <span class="rk">R</span>' : ''), r.espnId, true, true)}</td>`;
    case 'pos': return `<td><span class="pp ${r.pos}">${r.pos}</span></td>`;
    case 'team': if (r.type === 'pick') return '<td></td>'; { const nick = teamNick(r.team) || r.team; return nick ? `<td class="b c" style="${teamStyle(nick)}">${withLogo(esc(nick), nick, true)}</td>` : '<td class="c"><span class="flat">FA</span></td>'; }
    case 'dteam': return r.dteam === FA ? '<td class="c"><span class="flat">FA</span></td>' : `<td class="c b" style="${ownerStyle(r.dteam)}">${esc(r.dteam)}</td>`;
    case 'age': return `<td>${f1(r.age)}</td>`;
    case 'value': return `<td><b>${Math.round(r.value).toLocaleString()}</b></td>`;
    case 'trend': if (r.type === 'pick') return '<td></td>'; return `<td>${r.trend > 0 ? `<span class="up">▲ ${Math.round(r.trend)}</span>` : r.trend < 0 ? `<span class="dn">▼ ${Math.abs(Math.round(r.trend))}</span>` : '<span class="flat">–</span>'}</td>`;
    case 'ppg': case 'ppg1': return `<td>${f1(r[k])}</td>`;
    case 'pts': return `<td>${r.pts != null ? Math.round(r.pts) : ''}</td>`;
    case 'started': return `<td>${esc(r.startedTxt)}</td>`;
    case 'vpp': return `<td>${r.vpp != null ? Math.round(r.vpp) : ''}</td>`;
    case 'rank': return `<td>${r.rank ?? ''}</td>`;
    case 'prank': return `<td>${r.rank && r.type !== 'pick' ? r.pos + r.prank : ''}</td>`;
    case 'pprank': return `<td>${r.pprank ? r.pos + r.pprank : ''}</td>`;
    default: return `<td>${esc(r[k] ?? '')}</td>`;
  }
};
const val = (r, k) => (k === 'pos' ? POS_ORDER[r.pos] ?? 9 : k === 'prank' ? r.prank : k === 'pprank' ? r.pprank : k === 'started' ? r.started : r[k]);
const cols = () => COLS.filter(([c]) => (c === 'dteam' ? scope() === 'league' : true));

// What the table lists right now: one team (plus its picks if ticked) or the whole league, narrowed by the filters.
function visible() {
  const id = model.myTeam(), q = ST.q.trim().toLowerCase();
  if (scope() === 'team') return [...CUR.players.filter(r => r.owner === id), ...(showPicks() ? CUR.picksOf(id) : [])];
  let list = CUR.players.filter(r => (ST.pos === 'All' || r.pos === ST.pos) && (ST.who === 'all' || (ST.who === 'rostered' ? r.owner != null : r.owner == null))
    && (!ST.owner || (ST.owner === FA ? r.owner == null : r.dteam === ST.owner)) && (!q || r.name.toLowerCase().includes(q) || (teamNick(r.team) || r.team || '').toLowerCase() === q));
  if (showPicks() && ST.who !== 'fa' && ST.pos === 'All' && !q) for (const t of CUR.ctx.teams.values()) if (!ST.owner || ST.owner === t.name) list = list.concat(CUR.picksOf(t.id));
  return list;
}
function table() {
  const k = ST.sort, d = ST.dir, C = cols(), league = scope() === 'league';
  const base = visible();
  const sorted = [...base].sort((a, b) => { const x = val(a, k), y = val(b, k); if (x == null || x === '') return 1; if (y == null || y === '') return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d || b.value - a.value; });
  const shown = league ? sorted.slice(0, ST.limit) : sorted;
  const head = C.map(([c, l]) => `<th data-sort="${c}" class="srt">${l}${k === c ? (d < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('');
  const ps = base.filter(r => r.type !== 'pick'), ages = ps.filter(r => r.age);
  const sum = f => base.reduce((a, r) => a + (f(r) || 0), 0), avgAge = ages.reduce((a, r) => a + r.age, 0) / (ages.length || 1);
  const foot = `<tr class="tierrow"><td colspan="${C.length}">${ps.length} players${base.length > ps.length ? ` + ${base.length - ps.length} picks` : ''} · total value ${Math.round(sum(r => r.value)).toLocaleString()} · avg age ${avgAge.toFixed(1)} · ${Math.round(sum(r => r.pts))} fantasy pts this year</td></tr>`;
  const more = sorted.length > shown.length ? `<p class="tsub"><button type="button" data-more>Show ${Math.min(150, sorted.length - shown.length)} more</button> (${shown.length} of ${sorted.length})</p>` : '';
  return `<table class="lgt rkt"><thead><tr>${head}</tr></thead><tbody>${shown.map(r => `<tr>${C.map(([c]) => cell(r, c)).join('')}</tr>`).join('')}${foot}</tbody></table>${more}`;
}

export async function html() {
  const id = model.myTeam(), ctx = await trade.buildContext(), t = id ? ctx.teams.get(id) : null;
  CUR = { ...(await load(ctx)) };
  const sc = scope(), owners = [...ctx.teams.values()].map(x => x.name).sort();
  const btn = (v, l) => `<button type="button" data-scope="${v}" class="${sc === v ? 'on' : ''}"${v === 'team' && !id ? ' disabled title="Choose a team at the top first"' : ''}>${l}</button>`;
  const filters = `<div class="rkbar" id="tmfilters"${sc === 'team' ? ' hidden' : ''}>${['All', 'QB', 'RB', 'WR', 'TE'].map(p => `<button type="button" data-pos="${p}" class="${ST.pos === p ? 'on' : ''}">${p}</button>`).join('')}
    <select data-who><option value="all">All players</option><option value="rostered"${ST.who === 'rostered' ? ' selected' : ''}>Rostered</option><option value="fa"${ST.who === 'fa' ? ' selected' : ''}>Free agents / waivers</option></select>
    <select data-owner><option value="">All teams</option><option${ST.owner === FA ? ' selected' : ''}>${FA}</option>${owners.map(o => `<option${ST.owner === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>
    <input type="search" data-q placeholder="Search player or NFL team" value="${esc(ST.q)}"></div>`;
  const title = t ? `<span class="own" style="${ownerStyle(t.name)}">${esc(t.name)}</span> <span class="tsub">#${t.strengthRank} in dynasty value · ${t.players.length} on roster</span>` : 'My Team';
  return `<div class="lg"><h2>${title}</h2>
  <div class="rkbar">${btn('team', 'My team')}${btn('league', 'Full league')}<label><input type="checkbox" data-picks${showPicks() ? ' checked' : ''}> Show picks in line</label></div>${filters}
  <div id="tmbody">${table()}</div>
  <p class="tsub">Value is the trade calculator's market value (picks priced the same way). Pos rank and overall rank are among all priced players. PPG rank needs 3+ games. Started is games started out of games he scored or started. Value / PPG is what the market pays per point of current scoring. Full league lists every rostered player plus free agents who have scored this year; "Free agent" means he is on no dynasty roster. Click a column to sort.</p></div>`;
}

const MOUNTED = new WeakSet();
export function mount(root) {
  if (MOUNTED.has(root)) return;
  MOUNTED.add(root);
  const redraw = () => { root.querySelector('#tmbody').innerHTML = table(); root.querySelectorAll('[data-pos]').forEach(b => b.classList.toggle('on', b.dataset.pos === ST.pos)); root.querySelectorAll('[data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === scope())); root.querySelector('#tmfilters').hidden = scope() === 'team'; };
  root.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.picks !== undefined) store.set(['team', 'picks'], t.checked);
    else if (t.dataset.who !== undefined) { ST.who = t.value; ST.limit = 150; } else if (t.dataset.owner !== undefined) { ST.owner = t.value; ST.limit = 150; } else return;
    redraw();
  });
  root.addEventListener('input', e => { if (e.target.dataset.q !== undefined) { ST.q = e.target.value; ST.limit = 150; redraw(); } });
  root.addEventListener('click', e => {
    const t = e.target;
    if (!root.querySelector('#tmbody')) return;
    if (t.dataset.scope) { if (!t.disabled) { store.set(['team', 'scope'], t.dataset.scope); redraw(); } return; }
    if (t.dataset.pos) { ST.pos = t.dataset.pos; ST.limit = 150; return redraw(); }
    if (t.dataset.more !== undefined) { ST.limit += 150; return redraw(); }
    const c = t.closest?.('[data-sort]')?.dataset.sort;
    if (!c) return;
    ST.dir = ST.sort === c ? -ST.dir : (['name', 'pos', 'dteam', 'slot', 'team', 'rank', 'prank', 'pprank'].includes(c) ? 1 : -1); ST.sort = c; redraw();
  });
}
