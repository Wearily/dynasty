// Dynasty rankings: every player the market prices, ranked by dynasty value with tiers, positional rank, owner and trend.
import * as trade from './trade.js';
import { ownerName, ownerStyle, current } from './data.js';
import { esc } from './util.js';

const FA = 'Free agent';
const POS = ['All', 'QB', 'RB', 'WR', 'TE', 'Rookies'];
const COLS = [['rank', '#'], ['name', 'Player'], ['pos', 'Pos'], ['prank', 'Pos rank'], ['team', 'NFL'], ['age', 'Age'], ['owner', 'Owner'], ['value', 'Value'], ['trend', 'Trend']];
let ST = { pos: 'All', who: 'all', owner: '', q: '', sort: 'value', dir: -1, limit: 150 }, ROWS = null;

async function rows() {
  const ctx = await trade.buildContext(), lg = ctx.lg;
  const list = [...ctx.pool.values()].filter(a => a.type === 'player' && a.value > 0 && /^(QB|RB|WR|TE)$/.test(a.pos));
  list.sort((a, b) => b.value - a.value);
  const cnt = {};
  let tier = 1, size = 0;
  list.forEach((a, i) => {
    a.rank = i + 1; a.prank = (cnt[a.pos] = (cnt[a.pos] || 0) + 1);
    // Top tiers break on big drops; deeper down the same drop is a smaller share of the value, so the threshold tightens with depth and tiers stay a handful of players wide.
    const prev = list[i - 1], gap = prev ? prev.value - a.value : 0, cut = Math.max(0.05 * (prev?.value || 0) * (i < 24 ? 1 : 0.4), 1);
    if (i && gap > cut && (i < 24 || size >= 4)) { tier++; size = 0; }
    size++;
    a.tier = tier;
    a.ownerName = a.owner != null ? ownerName(lg, a.owner) : '';
  });
  return list;
}

const arrow = t => (t > 0 ? `<span class="up">▲ ${Math.round(t)}</span>` : t < 0 ? `<span class="dn">▼ ${Math.abs(Math.round(t))}</span>` : '<span class="flat">–</span>');
const key = (a, k) => (k === 'owner' ? a.ownerName : a[k]);

function tableHtml() {
  const q = ST.q.trim().toLowerCase();
  let list = ROWS.filter(a => (ST.pos === 'All' || (ST.pos === 'Rookies' ? a.rookie : a.pos === ST.pos))
    && (ST.who === 'all' || (ST.who === 'rostered' ? a.owner != null : a.owner == null))
    && (!ST.owner || (ST.owner === FA ? a.owner == null : a.ownerName === ST.owner)) && (!q || a.name.toLowerCase().includes(q) || (a.team || '').toLowerCase() === q));
  const k = ST.sort, d = ST.dir;
  list = [...list].sort((a, b) => { const x = key(a, k), y = key(b, k); if (x == null || x === '') return 1; if (y == null || y === '') return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d || a.rank - b.rank; });
  const shown = list.slice(0, ST.limit);
  let body = '', lastTier = null;
  for (const a of shown) {
    if (k === 'value' && d < 0 && a.tier !== lastTier) body += `<tr class="tierrow"><td colspan="${COLS.length}">Tier ${a.tier}</td></tr>`;
    lastTier = a.tier;
    body += `<tr><td>${a.rank}</td><td class="nm">${esc(a.name)}${a.rookie ? ' <span class="rk">R</span>' : ''}</td><td><span class="pp ${a.pos}">${a.pos}</span></td><td>${a.pos}${a.prank}</td><td>${esc(a.team || 'FA')}</td><td>${a.age != null ? a.age.toFixed(1) : ''}</td>`
      + `<td>${a.ownerName ? `<span class="own" style="${ownerStyle(a.ownerName)}">${esc(a.ownerName)}</span>` : '<span class="flat">Free agent</span>'}</td><td><b>${Math.round(a.value).toLocaleString()}</b></td><td>${arrow(a.trend)}</td></tr>`;
  }
  const head = COLS.map(([c, l]) => `<th data-sort="${c}" class="srt">${l}${ST.sort === c ? (ST.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('');
  return `<table class="lgt rkt"><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${COLS.length}">No players match.</td></tr>`}</tbody></table>`
    + (list.length > shown.length ? `<p class="tsub"><button type="button" data-more>Show ${Math.min(150, list.length - shown.length)} more</button> (${shown.length} of ${list.length})</p>` : `<p class="tsub">${list.length} players.</p>`);
}

export async function html() {
  ROWS = await rows();
  const owners = [...new Set(ROWS.map(a => a.ownerName).filter(Boolean))].sort();
  return `<div class="lg"><h2>Dynasty Rankings</h2><p class="tsub">Every priced player ranked by the same dynasty values the trade calculator uses. Tiers break where the value drops sharply. Trend is the market's 30-day move. Click a column to sort.</p>
  <div class="rkbar">${POS.map(p => `<button type="button" data-pos="${p}" class="${ST.pos === p ? 'on' : ''}">${p}</button>`).join('')}
  <select data-who><option value="all">All players</option><option value="rostered"${ST.who === 'rostered' ? ' selected' : ''}>Rostered</option><option value="fa"${ST.who === 'fa' ? ' selected' : ''}>Free agents</option></select>
  <select data-owner><option value="">All owners</option><option${ST.owner === FA ? ' selected' : ''}>${FA}</option>${owners.map(o => `<option${ST.owner === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>
  <input type="search" data-q placeholder="Search player or team" value="${esc(ST.q)}"></div><div id="rkbody">${tableHtml()}</div></div>`;
}

const MOUNTED = new WeakSet();
export function mount(root) {
  if (MOUNTED.has(root)) return;
  MOUNTED.add(root);
  const redraw = () => { root.querySelector('#rkbody').innerHTML = tableHtml(); root.querySelectorAll('[data-pos]').forEach(b => b.classList.toggle('on', b.dataset.pos === ST.pos)); };
  root.addEventListener('click', e => {
    const t = e.target;
    if (t.dataset.pos) { ST.pos = t.dataset.pos; ST.limit = 150; redraw(); }
    else if (t.dataset.more !== undefined) { ST.limit += 150; redraw(); }
    else if (t.dataset.sort) { const c = t.dataset.sort; ST.dir = ST.sort === c ? -ST.dir : (c === 'name' || c === 'pos' || c === 'team' || c === 'owner' || c === 'rank' || c === 'prank' ? 1 : -1); ST.sort = c; redraw(); }
  });
  root.addEventListener('change', e => { if (e.target.dataset.who !== undefined) ST.who = e.target.value; else if (e.target.dataset.owner !== undefined) ST.owner = e.target.value; else return; ST.limit = 150; redraw(); });
  root.addEventListener('input', e => { if (e.target.dataset.q !== undefined) { ST.q = e.target.value; ST.limit = 150; redraw(); } });
}
