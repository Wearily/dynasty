// "My Team": the selected team's roster as a stat sheet (dynasty value, age, 30-day move, this year's fantasy production, role).
import * as trade from './trade.js';
import * as model from './model.js';
import { state, loadStats, loadStarts, ownerStyle, teamNick } from './data.js';
import * as store from './store.js';
import { esc, withFace, withLogo, teamStyle } from './util.js';

const COLS = [['name', 'Player', 'l'], ['pos', 'Pos'], ['slot', 'Slot'], ['team', 'NFL'], ['age', 'Age'], ['value', 'Dynasty value'], ['rank', 'Overall rank'], ['prank', 'Pos rank'], ['trend', '30d Δ'],
  ['ppg', 'PPG ’26'], ['pts', 'Pts ’26'], ['gp', 'GP'], ['pprank', 'PPG pos rank'], ['started', 'Started'], ['ppg1', 'PPG ’25'], ['vpp', 'Value / PPG']];
const POS_ORDER = { QB: 0, RB: 1, WR: 2, TE: 3 };
let ST = { sort: 'value', dir: -1 };
const showPicks = () => store.get(['team', 'picks'], false);
const ORD = n => ['', '1st', '2nd', '3rd', '4th', '5th'][n] || `${n}th`;
const f1 = v => (v == null || Number.isNaN(v) ? '' : v.toFixed(1));

async function rows(ctx, rosterId) {
  const lg = ctx.lg, season = Number(state.nfl.season);
  const [cur, prev, starts] = await Promise.all([loadStats(season), loadStats(season - 1), loadStarts(lg).catch(() => new Map())]);
  const R = lg.rosters.find(r => r.roster_id === rosterId) || { starters: [], reserve: [], taxi: [] };
  const slotOf = id => ((R.starters || []).includes(id) ? 'Starter' : (R.reserve || []).includes(id) ? 'IR' : (R.taxi || []).includes(id) ? 'Taxi' : 'Bench');
  const espn = new Map(state.players.map(p => [p.id, p.espnId]));
  // league-wide ranks come from every priced player; the ppg rank from everyone with games at his position
  const all = [...ctx.pool.values()].filter(a => a.type === 'player' && a.value > 0).sort((a, b) => b.value - a.value);
  const rank = new Map(all.map((a, i) => [a.id, i + 1])), cnt = {}, prank = new Map(all.map(a => [a.id, (cnt[a.pos] = (cnt[a.pos] || 0) + 1)]));
  const ppgBy = {};
  for (const a of all) { const s = cur.get(a.pid); if (s?.gp >= 3) (ppgBy[a.pos] ||= []).push(s.pts / s.gp); }
  for (const k in ppgBy) ppgBy[k].sort((a, b) => b - a);
  const own = ctx.teams.get(rosterId);
  const pickRows = own.picks.map(a => ({ type: 'pick', id: a.id, name: `${a.season} ${a.season === ctx.y0 && a.slot ? `${a.round}.${String(a.slot).padStart(2, '0')}` : ORD(a.round)}${a.orig !== rosterId ? ` (${a.origName})` : ''}`, pos: 'PICK', slot: 'Pick', value: trade.assetValue(a, ctx), season: a.season, round: a.round, trend: 0 }));
  return [...own.players.map(a => {
    const s = cur.get(a.pid), p = prev.get(a.pid), st = starts.get(rosterId)?.get(a.pid);
    const ppg = s?.gp ? s.pts / s.gp : null;
    return { ...a, espnId: espn.get(a.pid) || ctx.market.players.get(a.pid)?.espnId || '', slot: slotOf(a.pid), rank: rank.get(a.id) ?? null, prank: prank.get(a.id) ?? null, ppg, pts: s?.pts ?? null, gp: s?.gp ?? null,
      pprank: ppg != null && s.gp >= 3 && ppgBy[a.pos] ? ppgBy[a.pos].filter(x => x > ppg).length + 1 : null,
      started: st && st.healthy >= 1 ? st.started / st.healthy : null, startedTxt: st ? `${st.started}/${st.healthy}` : '', ppg1: p?.gp ? p.pts / p.gp : null,
      vpp: ppg ? a.value / ppg : null };
  }), ...pickRows];
}

let CUR = null;
const cell = (r, k) => {
  switch (k) {
    case 'name': if (r.type === 'pick') return `<td class="nm l" style="white-space:nowrap">${withFace(esc(r.name), '', true, true)}</td>`; return `<td class="nm l" style="white-space:nowrap">${withFace(esc(r.name) + (r.rookie ? ' <span class="rk">R</span>' : ''), r.espnId, true, true)}</td>`;
    case 'pos': return `<td><span class="pp ${r.pos}">${r.pos}</span></td>`;
    case 'team': if (r.type === 'pick') return '<td></td>'; { const nick = teamNick(r.team) || r.team; return nick ? `<td class="b c" style="${teamStyle(nick)}">${withLogo(esc(nick), nick, true)}</td>` : '<td class="c"><span class="flat">FA</span></td>'; }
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
function table() {
  const k = ST.sort, d = ST.dir;
  const base = CUR.list.filter(r => r.type !== 'pick' || showPicks());
  const list = [...base].sort((a, b) => { const x = val(a, k), y = val(b, k); if (x == null || x === '') return 1; if (y == null || y === '') return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d || b.value - a.value; });
  const head = COLS.map(([c, l]) => `<th data-sort="${c}" class="srt">${l}${k === c ? (d < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('');
  const sum = (f, ps) => base.filter(r => !ps || ps.includes(r.pos)).reduce((a, r) => a + (f(r) || 0), 0);
  const ages = base.filter(r => r.age), avgAge = ages.reduce((a, r) => a + r.age, 0) / (ages.length || 1);
  const foot = `<tr class="tierrow"><td colspan="${COLS.length}">${base.filter(r => r.type !== 'pick').length} players${showPicks() ? ` + ${base.filter(r => r.type === 'pick').length} picks` : ''} · total value ${Math.round(sum(r => r.value)).toLocaleString()} · avg age ${avgAge.toFixed(1)} · ${Math.round(sum(r => r.pts))} fantasy pts this year</td></tr>`;
  return `<table class="lgt rkt"><thead><tr>${head}</tr></thead><tbody>${list.map(r => `<tr>${COLS.map(([c]) => cell(r, c)).join('')}</tr>`).join('')}${foot}</tbody></table>`;
}

export async function html() {
  const id = model.myTeam();
  if (!id) return '<div class="lg"><h2>My Team</h2><p class="tsub">Choose a team in <b>My team</b> at the top of the page to see its roster here.</p></div>';
  const ctx = await trade.buildContext(), t = ctx.teams.get(id);
  CUR = { list: await rows(ctx, id) };
  return `<div class="lg"><h2><span class="own" style="${ownerStyle(t.name)}">${esc(t.name)}</span> <span class="tsub">#${t.strengthRank} in dynasty value · ${CUR.list.filter(r => r.type !== 'pick').length} on roster</span></h2>
  <label class="rkbar"><input type="checkbox" data-picks${showPicks() ? ' checked' : ''}> Show picks in line (next three classes, valued like the trade calculator)</label>
  <div id="tmbody">${table()}</div>
  <p class="tsub">Value is the trade calculator's market value. Pos rank and overall rank are among all priced players. PPG rank needs 3+ games. Started is games started out of games he scored or started. Value / PPG is what the market pays per point of current scoring. Click a column to sort.</p></div>`;
}

const MOUNTED = new WeakSet();
export function mount(root) {
  if (MOUNTED.has(root)) return;
  MOUNTED.add(root);
  root.addEventListener('change', e => { if (e.target.dataset.picks !== undefined) { store.set(['team', 'picks'], e.target.checked); root.querySelector('#tmbody').innerHTML = table(); } });
  root.addEventListener('click', e => {
    const c = e.target.closest?.('[data-sort]')?.dataset.sort;
    if (!c || !root.querySelector('#tmbody')) return;
    ST.dir = ST.sort === c ? -ST.dir : (['name', 'pos', 'slot', 'team', 'rank', 'prank', 'pprank'].includes(c) ? 1 : -1); ST.sort = c;
    root.querySelector('#tmbody').innerHTML = table();
  });
}
