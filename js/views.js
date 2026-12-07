// Each view returns the HTML of one sheet (a <table class="waffle">). Editable and clickable cells
// register a handler here and carry its id; app.js wires the events.
import { state, current, leagueFor, ownerStyle, loadMatchups, upcomingClass } from './data.js';
import * as model from './model.js';
import { esc, isNum, num, fixed, loose, pct, usDate, isoDate, scale2, scale3, teamStyle, yy, TEAM_NAME, withFace, withLogo } from './util.js';

export const handlers = new Map();
let nextId = 0;
export const resetHandlers = () => { handlers.clear(); nextId = 0; };
// edit: {value, commit(text), list?: string[], area?: bool};  click: {click()}
const on = h => { const id = String(++nextId); handlers.set(id, h); return ` data-h="${id}"`; };

const td = (html = '', cls = '', style = '', extra = '') => `<td${cls ? ` class="${cls}"` : ''}${style ? ` style="${style}"` : ''}${extra}>${html}</td>`;
const cols = widths => `<colgroup>${widths.map(w => `<col style="width:${w}px">`).join('')}</colgroup>`;
const table = (widths, head, body) => `<table class="waffle">${cols(widths)}<thead>${head}</thead><tbody>${body}</tbody></table>`;
const owner = (name, cls = '') => td(esc(name), cls, ownerStyle(name));
const check = v => `<span class="cb${v ? ' on' : ''}"></span>`;
const TEAM_LIST = Object.values(TEAM_NAME).sort();

/* ================= Data Source ================= */

const ROUND_BG = ['#cfe2f3', '#fff2cc', '#f4cccc', '#ead1dc', '#d9ead3', '#d9d2e9'];
const DS = [
  // key, header, width, kind
  ['slot', '', 52], ['name', 'Name', 138], ['pos', 'Pos', 34], ['team', 'Team', 92], ['nflPick', 'NFL Draft Pick', 44],
  ['on', 'ON', 46], ['drafted', 'Drafted', 54], ['available', 'Available?', 58], ['notes', 'Notes', 120],
  ['adrian', 'Adrian', 50], ['sleeper', 'Sleeper', 54], ['ktc', 'KTC', 48], ['diff', 'S/A Val Diff', 48], ['avg', 'AVG', 48],
  ['value', 'Value Rating', 58], ['floor', 'Floor', 50], ['ceiling', 'Ceiling', 50], ['room', 'Room', 50], ['skill', 'Skill', 50],
  ['birthday', 'Birthday', 74], ['age', 'Age (Season Start)', 40], ['ageRate', 'Age Rate', 54], ['news', 'News', 50], ['year1', 'Year 1', 50],
  ['year2', 'Year 2+', 50], ['ppr', 'PPR Val', 50], ['capital', 'Draft Capital', 56], ['injury', 'Injury', 50], ['ras', 'RAS', 50],
  ['grade', 'NFL Grade', 56], ['bonus', 'Bonus', 50], ['posNeed', 'Pos Need', 54], ['avgAll', 'AVG', 62], ['weighted', 'Weighted Exlude Empties', 72],
];
const RANKING = new Set(['adrian', 'sleeper', 'ktc', 'diff', 'avg']);
const SCALED = new Set([...model.RATING_KEYS, 'avgAll', 'weighted']);
const NUM_EDIT = new Set(['adrian', 'sleeper', 'ktc', 'value', 'floor', 'ceiling', 'room', 'skill', 'news', 'year1', 'year2', 'ppr', 'capital', 'injury', 'ras', 'grade', 'bonus', 'posNeed']);
const TWO_DP = new Set(['ageRate', 'ras', 'grade', 'avgAll', 'weighted']);
const FROZEN = { slot: 'fc', name: 'fc fcm', pos: 'fc', team: 'fc', nflPick: 'fc fend' };
const SORTABLE = ['adrian', 'sleeper', 'ktc', 'diff', 'avg', 'value', 'floor', 'ceiling', 'room', 'skill', 'age', 'ageRate', 'news', 'year1', 'year2', 'ppr', 'capital', 'injury', 'ras', 'grade', 'bonus', 'posNeed', 'avgAll', 'weighted'];
export const DS_LABEL = Object.fromEntries(DS.map(([k, h]) => [k, h || 'Draft']));

export function dataSource(year) {
  const info = model.classInfo(year), { rows, weights, sort } = info;
  const scales = {};
  for (const k of SCALED) scales[k] = scale3(rows.map(r => r[k]));
  scales.diff = scale3(rows.map(r => r.diff), 0);
  const set = (r, k, parse) => text => model.setCell(year, r.key, k, parse ? parse(text) : text.trim());

  const groupRow = `<tr class="frozen">${td(year, 'b c fc', 'background:#d9ead3')}
    <td class="b c m fc fcm" colspan="2" rowspan="2">Player</td><td class="b c m fc fend" colspan="2" rowspan="2">Draft<br>Details</td>
    <td class="b c m" rowspan="2">ON<br>BOARD</td><td class="b c m" colspan="3" rowspan="2">Draft Board</td>
    <td class="b c m rk" colspan="5" rowspan="2">RANKINGS</td><td class="b c" colspan="20">Draft Rating System</td></tr>`;
  const total = model.RATING_KEYS.reduce((a, k) => a + weights[k], 0);
  const weightRow = `<tr class="frozen"><td class="b c m fc" rowspan="2">Draft</td>${DS.slice(14).map(([k]) => {
    if (k === 'avgAll') return td(pct(total), 'b r');
    if (!model.RATING_KEYS.includes(k)) return td();
    return td(pct(weights[k]), 'b r edit', '', on({ value: String(Math.round(weights[k] * 1e4) / 100), commit: t => { const v = num(t.replace('%', '')); model.invalidate(); return v == null ? null : ['class', year, 'weights', k, v / 100]; } }));
  }).join('')}</tr>`;
  const nameRow = `<tr class="frozen hdr">${DS.slice(1).map(([k, h]) => td(esc(h), `b ${FROZEN[k] || ''}${RANKING.has(k) ? ' rk' : ''}`, '', ` title="${esc(h)}"`)).join('')}</tr>`;

  const body = rows.map(r => {
    const round = r.slot === 'UDFA' ? -1 : Number(r.slot.split('.')[0]) - 1;
    const cells = DS.map(([k]) => {
      const v = r[k], fz = FROZEN[k] || '';
      switch (k) {
        case 'slot': return td(r.slot, `c ${fz}${round < 0 ? ' udfa' : ''}`, round >= 0 ? `background:${ROUND_BG[round % ROUND_BG.length]}` : '');
        case 'name': return td(withFace(esc(r.name), r.espnId, !!r.team) + (r.added ? `<span class="x"${on({ click: () => model.removePlayer(year, r.key) })} title="Remove row">×</span>` : ''), fz);
        case 'pos': return td(esc(v), `${fz} edit${r.edited.has('pos') ? ' ovr' : ''}`, '', on({ value: v || '', commit: t => model.setCell(year, r.key, 'pos', t.trim().toUpperCase()) }));
        case 'team': return td(withLogo(esc(v), v), `b c ${fz} edit${r.edited.has('team') ? ' ovr' : ''}`, teamStyle(v), on({ value: v || '', list: TEAM_LIST, commit: set(r, 'team') }));
        case 'nflPick': return td(v == null ? '' : (r.pickProjected ? '~' : '') + esc(v), `${fz} edit${r.pickProjected ? ' proj' : ''}${r.edited.has('nflPick') ? ' ovr' : ''}`, '', on({ value: r.pickProjected ? '' : v ?? '', commit: t => model.setCell(year, r.key, 'nflPick', num(t) ?? t.trim()) }) + (r.pickProjected ? ' title="Projected from ESPN prospect rank — the NFL draft has not happened yet"' : ''));
        case 'on': return td(check(r.on), 'c click', '', on({ click: () => model.setCell(year, r.key, 'on', !r.on) }));
        case 'drafted': return td(esc(v), 'c');
        case 'available': return td(r.available ? 'TRUE' : 'FALSE', 'c sm');
        case 'notes': return td(esc(v), 'edit clip', '', on({ value: v || '', commit: set(r, 'notes') }) + (v ? ` title="${esc(v)}"` : ''));
        case 'diff': return td(isNum(v) ? v : '', 'r rk', v ? `background:${scales.diff(v)}` : '');
        case 'avg': return td(fixed(v, 1), 'r rk');
        case 'birthday': return td(usDate(v), 'r edit', '', on({ value: usDate(v), commit: t => model.setCell(year, r.key, 'birthday', t.trim() ? isoDate(t) : '') }));
        case 'age': return td(fixed(v, 1), 'r', 'background:#f3f3f3');
        default: {
          const text = TWO_DP.has(k) ? fixed(v, 2) : k === 'capital' ? fixed(v, 1) : RANKING.has(k) ? (isNum(v) ? v : '') : loose(v);
          const bg = SCALED.has(k) && isNum(v) ? `background:${scales[k](v)}` : '';
          const ed = NUM_EDIT.has(k) ? on({ value: isNum(v) ? String(v) : '', commit: set(r, k, num) }) : '';
          return td(text, `r${RANKING.has(k) ? ' rk' : ''}${ed ? ' edit' : ''}`, bg, ed);
        }
      }
    });
    return `<tr${r.on ? '' : ' class="off"'}>${cells.join('')}</tr>`;
  }).join('');
  const addRow = `<tr>${td('UDFA', 'c udfa fc')}${td('', 'fc fcm edit add', '', on({ value: '', placeholder: 'Add player…', commit: t => model.addPlayer(year, t) }))}${td('', 'fc')}${td('', 'fc')}${td('', 'fc fend')}${DS.slice(5).map(([k]) => td('', RANKING.has(k) ? 'rk' : '')).join('')}</tr>`;
  return table(DS.map(c => c[2]), groupRow + weightRow + nameRow, body + addRow);
}

/* ================= Mock + Real Results ================= */

export async function board(year, kind, idx) {
  await model.prepareGrades(year, kind);
  const b = model.board(year, kind, idx), { cls } = b;
  const g = 0, live = 0, hasDesc = kind === 'mock';
  const widths = [58, 72, 62, 150, 44, 96, 46, 58, 132, 84, 36, 96, ...(hasDesc ? [250] : [])];
  const sortKey = cls.sort.col, sortLabel = DS_LABEL[sortKey] || 'Value';
  const val = r => r[sortKey];
  const shade = scale2(b.available.map(val), cls.sort.dir === 'asc');
  const needShade = scale2([0, 10], false);
  const fmtVal = v => (isNum(v) ? (sortKey === 'avg' || sortKey === 'age' ? v.toFixed(1) : Number.isInteger(v) ? String(v) : v.toFixed(2)) : esc(v ?? ''));
  const names = b.available.map(r => r.name);
  const nd = b.needs;
  const needTip = nd ? `How badly the drafter needed this position relative to the rest of their own roster (5 = neutral; a team strong everywhere is not penalised). Ranks each roster's top ${Object.entries(nd.starters).map(([p, k]) => `${k} ${p}`).join(' / ')} from the ${nd.season} season by points per game (missed games count against)${nd.usesValue ? ' and by current dynasty value' : ''}. The grade moves about one step for every 3–5 points of need.` : '';
  const roomTip = (p) => p.room ? `${esc(p.owner)} ${p.pos} room going in: ${p.room.ppg.toFixed(1)} PPG (${ordinal(p.room.ppgRank)} of ${nd.teams.size})${p.room.valueRank ? `, dynasty value ${ordinal(p.room.valueRank)}` : ''}` : '';
  const nowTip = p => p.now ? `Re-draft rank today: ${p.now.rank} (went ${p.pickNo}). Dynasty value ${p.now.value || '—'} (${ordinal(p.now.valueRank)} in class), ${p.now.ppg.toFixed(1)} pts per game played since (${ordinal(p.now.ppgRank)})` : '';

  const head = `<tr class="frozen"><td class="b c" colspan="3">Pick Details${b.order.projected ? ' <span class="note">(projected order)</span>' : ''}</td><td class="b c bl" colspan="${5 + g + live}">Mock Draft</td><td class="b c bl${hasDesc ? '' : ' br2'}" colspan="4">Available</td>${hasDesc ? '<td class="b c m bl2" rowspan="2">Description</td>' : ''}</tr>
    <tr class="frozen hdr">${['Pick', 'Drafter', 'Via'].map(h => td(h, 'b')).join('')}${td('Proj', 'b bl')}${td('Pos', 'b')}${td('Team', 'b')}${td('Need', 'b', '', ` title="${esc(needTip)}"`)}${td('Grade', 'b', '', ` title="${b.hindsight ? 'Live: where the player would go in a re-draft today (dynasty value + production since) vs. where he went, adjusted for the positional need at draft time' : 'Pick vs. board rank, adjusted for positional need'}"`)}${td('Player', 'b bl')}${td(`<span class="dd"><span>${esc(sortLabel)}</span><span class="dir">${cls.sort.dir === 'asc' ? '▲' : '▼'}</span><span class="caret">▾</span></span>`, 'b clip click', '', ` title="Sort by — click to change"` + on({ menu: SORTABLE.map(k => ({ label: DS_LABEL[k], on: k === sortKey, pick: () => model.toggleSort(year, k) })) }))}${td('Pos', 'b')}${td('Team', 'b')}</tr>`;

  const n = Math.max(b.rows.length + 6, b.available.length + 2);
  let body = '';
  for (let i = 0; i < n; i++) {
    const p = b.rows[i], a = b.available[i];
    let left;
    if (p) {
      const proj = kind === 'mock'
        ? td(withFace(esc(p.player), p.espnId, !!p.team), 'bl edit', '', on({ value: p.player, list: names, commit: t => [...b.path, 'picks', p.label, t.trim() || null] }))
        : td(withFace(esc(p.player), p.espnId, !!p.team), 'bl');
      left = td(p.label) + owner(p.owner) + (p.via === '-' ? td('-') : owner(p.via)) + proj + td(esc(p.pos)) + td(withLogo(esc(p.team), p.team), 'b c', teamStyle(p.team))
        + td(isNum(p.need) ? p.need.toFixed(1) : '', 'r', isNum(p.need) ? `background:${needShade(p.need)}` : '', p.room ? ` title="${roomTip(p)}"` : '')
        + td(p.grade, 'b c', '', p.now ? ` title="${esc(nowTip(p))}"` : '')
        ;
    } else {
      left = td('UDFA', 'udfa') + td() + td() + td('', 'bl') + td().repeat(4 + g + live);
    }
    const right = a
      ? td(withFace(esc(a.name), a.espnId, !!a.team), 'bl clip') + td(fmtVal(val(a)), 'r', isNum(val(a)) ? `background:${shade(val(a))}` : '') + td(esc(a.pos)) + td(withLogo(esc(a.team), a.team), 'b c', teamStyle(a.team))
      : td('', 'bl') + td().repeat(3);
    const desc = hasDesc && i === 0 ? td(esc(b.description), 'bl2 desc edit', '', ` rowspan="${n}"` + on({ value: b.description, area: true, commit: t => [...b.path, 'description', t] })) : '';
    body += `<tr>${left}${right}${desc}</tr>`;
  }
  return table(widths, head, body);
}
const ordinal = n => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`;

/* ================= Draft Order ================= */

const RULE_BG = r => (r === 'Champion' ? '#93c47d' : r === 'Toilet Bowl Loser' ? '#e06666' : /excluding champion/.test(r) ? '#d9ead3' : /non-toilet/.test(r) ? '#ffe599' : '#f4cccc');
const ROUND_FILL = ['#b7e1cd', '#ffe599', '#f4c7c3', '#efefef', '#cfe2f3', '#d9d2e9'];

export function draftOrderView(year) {
  const o = model.draftOrder(year), future = year >= upcomingClass() ? model.futureOwnership(year) : [];
  const basis = o.basis, rules = basis?.order || [];
  const RW = [30, 44, 84, 44, 56, 70, 70, 290];
  const widths = [51, 84, 84, 4, 84, 84, 84, ...(basis ? RW : []), ...future.flatMap(() => [30, 51, 84, 84])];
  const gap = '<td class="gap"></td>';
  const ruleHead = basis ? `${gap}<td class="b c" colspan="7">Draft Order Rule — ${basis.season} season${basis.decided ? '' : ' <span class="note">(standings so far; champion and toilet-bowl loser assumed from seeds)</span>'}</td>` : '';
  const ruleCols = basis ? gap + ['Pick', 'Team', 'Seed', 'Record', 'PF', 'Max PF', 'RULE'].map(h => td(h, 'b c')).join('') : '';
  const head = `<tr class="frozen"><td class="b c" colspan="3">Pick Ownership <span class="note">updated ${state.loadedAt ? state.loadedAt.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</span></td><td class="fz"></td><td class="b c" colspan="3">Current Pick Order${o.projected ? ' <span class="note">(projected)</span>' : ''}</td>${ruleHead}${future.map(f => `${gap}<td class="b c" colspan="3">${yy(f.season)} Pick Ownership</td>`).join('')}</tr>
    <tr class="frozen hdr">${td('Round', 'b c')}${td('Owner', 'b c')}${td('Original', 'b c')}<td class="fz"></td>${td('Pick', 'b c')}${td('Owner', 'b c')}${td('Original', 'b c')}${ruleCols}${future.map(() => `${gap}${td('Round', 'b c')}${td('Owner', 'b c')}${td('Original', 'b c')}`).join('')}</tr>`;
  // When Sleeper already has the real order, flag any slot where it differs from what the rule gives.
  const body = o.picks.map((p, i) => {
    const end = p.slot === o.teams && p.round < o.rounds ? ' dbl' : '';
    const fill = ROUND_FILL[(p.round - 1) % ROUND_FILL.length];
    let rule = '';
    if (basis) {
      const r = rules[i];
      if (!r) rule = gap + td().repeat(7);
      else {
        const off = !o.projected && o.picks[i].original !== r.name;
        rule = gap + td(`1.${String(i + 1).padStart(2, '0')}`, 'c') + owner(r.name, off ? 'i' : '') + td(r.seed, 'c') + td(`${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}`, 'c')
          + td(r.pf.toFixed(2), 'r') + td(r.mpf.toFixed(2), 'r b') + td(esc(r.rule) + (off ? ' — Sleeper order differs' : ''), 'clip', `background:${RULE_BG(r.rule)}`, ` title="${esc(r.rule)}"`);
      }
    }
    const fut = future.map(f => {
      const r = f.rows[i];
      if (!r) return gap + td().repeat(3);
      const e = (i + 1) % o.teams === 0 && i + 1 < f.rows.length ? ' dbl' : '';
      return `${gap}${td(r.round, `c${e}`, `background:${ROUND_FILL[(r.round - 1) % ROUND_FILL.length]}`)}${owner(r.owner, `i${e}`)}${owner(r.original, e.trim())}`;
    }).join('');
    return `<tr>${td(p.round, `c${end}`, `background:${fill}`)}${owner(p.owner, `i${end}`)}${owner(p.original, end.trim())}<td class="fz"></td>${td(p.slot === 1 ? `<u>${p.label}</u>` : p.label, `c${end}`, p.round % 2 ? '' : 'background:#efefef')}${owner(p.owner, end.trim())}${p.original === p.owner ? td('', end.trim()) : owner(p.original, end.trim())}${rule}${fut}</tr>`;
  }).join('');
  return table(widths, head, body);
}

/* ================= Predictions ================= */


export async function predictionsView(season) {
  const lg = leagueFor(season);
  await loadMatchups(lg);
  const p = model.predictions(lg), n = p.owners.length, W = Math.max(10, n + 3);
  const grid = [];
  const put = (r, c, html) => { (grid[r] = grid[r] || [])[c] = html; };
  const span = (r, c, k, html) => { put(r, c, html); for (let i = 1; i < k; i++) put(r, c + i, ''); };

  // Records blocks (frozen)
  const block = (r0, title, rec) => {
    const s = scale3(rec.map(x => x.pct));
    span(r0, 0, n, td(title, 'b c hd', '', ` colspan="${n}"`));
    rec.forEach((x, i) => {
      put(r0 + 1, i, owner(x.name, 'b'));
      put(r0 + 2, i, td(x.w + x.l ? `${x.w}-${x.l}` : '', ''));
      put(r0 + 3, i, td(pct(x.pct), 'r', isNum(x.pct) ? `background:${s(x.pct)}` : ''));
    });
  };
  block(0, 'Composite Records', p.comp); block(4, 'Real Records', p.real); block(8, 'Proj Records', p.proj);
  const rankTable = (r0, c0, heads, list, extra) => {
    heads.forEach((h, i) => put(r0, c0 + i, td(h, 'b clip hd')));
    const s = scale3(list.map(x => x.pct));
    for (let i = 0; i < n; i++) {
      const x = list[i], style = i < (lg.league.settings.playoff_teams || 4) ? 'b' : i >= n - 4 ? 'i' : '';
      put(r0 + 1 + i, c0, td(i + 1, `c ${style}`));
      put(r0 + 1 + i, c0 + 1, x ? owner(x.name) : td());
      put(r0 + 1 + i, c0 + 2, x ? (extra ? extra(x) : td(pct(x.pct), 'r', `background:${s(x.pct)}`)) : td());
    }
  };
  // Composite ranking sits beside the records, header across the first two rows.
  ['COMPOSITE RANK', 'COMPOSITE Ranking', 'Win Perc'].forEach((h, i) => { put(0, n + i, td(h, 'b clip hd m', '', ' rowspan="2"')); put(1, n + i, ''); });
  { const s = scale3(p.compRank.map(x => x.pct));
    for (let i = 0; i < n; i++) { const x = p.compRank[i]; put(2 + i, n, td(i + 1, 'c' + (i < 4 ? ' b' : i >= n - 4 ? ' i' : ''))); put(2 + i, n + 1, x ? owner(x.name) : td()); put(2 + i, n + 2, x ? td(pct(x.pct), 'r', `background:${s(x.pct)}`) : td()); } }
  const FROZEN_ROWS = 12;

  // Weeks down the left
  let r = FROZEN_ROWS;
  const top = r;
  for (const wk of p.weeks) {
    span(r++, 0, 4, td(wk.title, 'b c hd', '', ' colspan="4"'));
    ['Team 1', 'Team 2', 'Proj Winner', 'Winner'].forEach((h, i) => put(r, i, td(h, 'b')));
    r++;
    for (const g of wk.games) {
      const score = g.winner != null ? ` title="${esc(p.names.get(g.t1))} ${g.p1.toFixed(2)} – ${g.p2.toFixed(2)} ${esc(p.names.get(g.t2))}"` : '';
      put(r, 0, g.t1 == null ? td() : owner(p.names.get(g.t1))); put(r, 1, g.t2 == null ? td() : owner(p.names.get(g.t2)));
      put(r, 2, td(esc(g.pick != null ? p.names.get(g.pick) : ''), 'click pickc', g.pick != null ? ownerStyle(p.names.get(g.pick)) : '', g.t1 == null ? '' : on({ click: () => model.cyclePick(lg, wk.week, g) }) + ' title="Click to pick the winner"'));
      put(r, 3, td(esc(g.winner != null ? p.names.get(g.winner) : ''), '', g.winner != null ? ownerStyle(p.names.get(g.winner)) : '', score));
      r++;
    }
  }
  // Rank tables to the right of the weeks
  rankTable(top, 4, ['Proj RANK', 'Proj Final Ranking', 'Win Perc'], p.projRank);
  rankTable(top, 7, ['REAL RANK', 'REAL Ranking', 'Win Perc'], p.realRank);
  const a = p.accuracy, ar = top + n + 2;
  put(ar, 5, td('<i><u>Predictions</u></i>', 'gold l', 'background:#ffff00'));
  put(ar, 6, td(`${a.right}-${a.wrong}`, 'b r gold', 'background:#ffff00'));
  put(ar, 7, td(pct(a.pct), 'b gold rr', isNum(a.pct) ? `background:${scale3([0, 1], 0.5)(a.pct)}` : ''));

  const rowsHtml = (from, to, cls) => { let out = ''; for (let i = from; i < to; i++) { let tr = ''; for (let c = 0; c < W; c++) { const cell = grid[i]?.[c]; tr += cell === undefined ? td() : cell; } out += `<tr${cls ? ` class="${cls}"` : ''}>${tr}</tr>`; } return out; };
  return table(Array.from({ length: W }, (_, i) => (i === n + 2 ? 170 : i >= n ? 124 : 76)), rowsHtml(0, FROZEN_ROWS, 'frozen'), rowsHtml(FROZEN_ROWS, Math.max(r, ar + 1) + 1));
}

/* ================= Power Rankings ================= */

export function powerView() {
  const list = model.powerRankings(), lg = current();
  const ownersNow = lg.rosters.map(r => state.seed.owners[r.owner_id] || lg.users.find(u => u.user_id === r.owner_id)?.display_name || `Team ${r.roster_id}`);
  const maxWeeks = Math.max(1, ...list.map(k => k.weeks.length));
  const widths = [84, ...Array.from({ length: maxWeeks }, () => [110, 60]).flat(), 30];
  const clone = () => JSON.parse(JSON.stringify(list));
  const save = fn => () => { const next = clone(); fn(next); model.savePower(next); };
  const commit = fn => t => { const next = clone(); if (fn(next, t.trim()) !== false) model.savePower(next); };
  let body = '';
  list.forEach((rk, ri) => {
    const size = Math.max(ownersNow.length, ...rk.weeks.map(w => w.order.length));
    let tr = td(esc(rk.ranker), 'b edit', '', on({ value: rk.ranker, commit: commit((nx, t) => { if (t) nx[ri].ranker = t; else nx.splice(ri, 1); }) }));
    rk.weeks.forEach((w, wi) => {
      tr += td(esc(w.label), 'b edit', '', on({ value: w.label, commit: commit((nx, t) => { if (t) nx[ri].weeks[wi].label = t; else if (nx[ri].weeks.length > 1) nx[ri].weeks.splice(wi, 1); else return false; }) })) + td('Change', 'b');
    });
    tr += td('+', 'c click plus', '', on({ click: save(nx => { const last = nx[ri].weeks[nx[ri].weeks.length - 1]; nx[ri].weeks.push({ label: nextLabel(last?.label), order: [...(last?.order || ownersNow)] }); }) }) + ' title="Add a week"');
    body += `<tr>${tr}${td().repeat(Math.max(0, widths.length - 2 - rk.weeks.length * 2))}</tr>`;
    for (let i = 0; i < size; i++) {
      let row = td(i + 1, 'r');
      rk.weeks.forEach((w, wi) => {
        const name = w.order[i] || '';
        row += td(esc(name), 'edit', ownerStyle(name), on({ value: name, list: ownersNow, commit: commit((nx, t) => {
          const o = nx[ri].weeks[wi].order, j = o.indexOf(t);
          if (!t || !ownersNow.includes(t)) return false;
          if (j >= 0) o[j] = o[i] || ''; // swap so the column stays a ranking
          o[i] = t;
        }) }));
        const prev = wi > 0 ? rk.weeks[wi - 1].order.indexOf(name) : -1;
        const d = prev < 0 || !name ? 0 : prev - i;
        row += td(d === 0 ? '-' : d > 0 ? `▲${d}` : `▼${-d}`, d > 0 ? 'up' : d < 0 ? 'down' : '');
      });
      body += `<tr>${row}${td().repeat(widths.length - 1 - rk.weeks.length * 2)}</tr>`;
    }
    body += `<tr>${td().repeat(widths.length)}</tr>`;
  });
  body += `<tr>${td('', 'edit add', '', on({ value: '', placeholder: 'Add ranker…', commit: commit((nx, t) => { if (!t) return false; nx.push({ ranker: t, weeks: [{ label: nextLabel(), order: [...ownersNow] }] }); }) }))}${td().repeat(widths.length - 1)}</tr>`;
  return table(widths, '', body);
}
function nextLabel(prev) {
  const m = /^(.*Week )(\d+)$/.exec(prev || '');
  if (m) return m[1] + (Number(m[2]) + 1);
  const s = current().season;
  return `${String(s).slice(2)}-${String(s + 1).slice(2)} Week ${state.nfl.display_week || state.nfl.week || 1}`;
}
