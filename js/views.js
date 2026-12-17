// Each view returns the HTML of one sheet (a <table class="waffle">). Editable and clickable cells
// register a handler here and carry its id; app.js wires the events.
import { ruleLink } from './rules.js';
import { state, current, leagueFor, ownerName, ownerStyle, loadMatchups, upcomingClass } from './data.js';
import * as model from './model.js';
import * as store from './store.js';
import { MODEL_KEYS, MODEL_CATS, MODEL_LABELS, MODEL_SHORT, MODEL_HELP } from './prospect.js';
import { esc, norm, isNum, num, fixed, loose, pct, usDate, isoDate, scale2, scale3, teamStyle, yy, TEAM_NAME, withFace, withLogo, ui, collegeCell } from './util.js';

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

// Dynasty rookie-draft round colours, used wherever a pick appears.
const roundBg = round => `background:${ROUND_FILL[(round - 1) % ROUND_FILL.length]}`;
const DS_LEGACY = [
  // key, header, width
  ['slot', '', 52], ['name', 'Name', 138], ['pos', 'Pos', 34], ['team', 'Team', 92], ['nflPick', 'NFL Draft Pick', 44],
  ['on', 'ON', 46], ['drafted', 'Drafted', 54], ['notes', 'Notes', 120],
  ['adrian', 'Adrian', 50], ['sleeper', 'Sleeper', 54], ['ktc', 'KTC', 48], ['diff', 'S/A Val Diff', 48], ['avg', 'AVG', 48],
  ['value', 'Value Rating', 58], ['floor', 'Floor', 50], ['ceiling', 'Ceiling', 50], ['room', 'Room', 50], ['skill', 'Skill', 50],
  ['birthday', 'Birthday', 74], ['age', 'Age (Season Start)', 40], ['ageRate', 'Age Rate', 54], ['news', 'News', 50], ['year1', 'Year 1', 50],
  ['year2', 'Year 2+', 50], ['ppr', 'PPR Val', 50], ['capital', 'Draft Capital', 56], ['injury', 'Injury', 50], ['ras', 'RAS', 50],
  ['grade', 'NFL Grade', 56], ['bonus', 'Bonus', 50], ['posNeed', 'Pos Need', 54], ['avgAll', 'AVG', 62], ['weighted', 'Weighted Exlude Empties', 72],
];
// Classes scored by the prospect model: the same left-hand sheet, then the rating categories (subtotal column first).
const catCols = Object.fromEntries(MODEL_CATS.map(c => [c.key, c.keys]));
const DS_MODEL = [
  ...DS_LEGACY.slice(0, 13),
  ['weighted', 'Overall (weighted)', 76], ['avgAll', 'AVG (all)', 58],
  ...MODEL_CATS.flatMap(c => [[`c_${c.key}`, 'Score', 62, c.key], ...c.keys.map(k => [k, MODEL_SHORT[k], 78, c.key])].slice(c.key === 'scout' ? 1 : 0)),
  ['age', 'Age (Draft Day)', 56], ['birthday', 'Birthday', 74],
];
const COLLEGE_COL = ['college', '', 30];
// With the University checkbox on, a school column joins the frozen player block right after Team.
const dsFor = year => {
  const base = model.isModelClass(year) ? DS_MODEL : DS_LEGACY;
  return ui.college ? [...base.slice(0, 4), COLLEGE_COL, ...base.slice(4)] : base;
};
// A school cell: ESPN logo (when Faces & logos is on) and the school's colours, like the NFL team cells.
const collegeTd = (name, cls = '', compact = false) => { const c = collegeCell(name, state.colleges?.teams, compact); return td(c.html, compact ? `c sq ${cls}`.trim() : `b c clip${c.style ? '' : ' none'} ${cls}`.trim(), c.style, c.title ? ` title="${esc(c.title)}"` : ''); };
// First column of each rating section: gets the heavy left border all the way down the sheet.
const groupStarts = year => {
  if (!model.isModelClass(year)) return new Set();
  const out = new Set(['weighted', 'age']);
  let last = null;
  for (const c of DS_MODEL) { if (c[3] && c[3] !== last) out.add(c[0]); last = c[3]; }
  return out;
};
const shortDate = iso => { const d = new Date(`${iso}T12:00:00`); return Number.isNaN(+d) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
// "Draft Details" cell: click to cycle through the projected drafts and the real NFL draft.
const draftHead = (year, info, x) => {
  const list = model.draftSources(year), src = info.source;
  const base = `<td class="b c m fc fend` ;
  if (list.length < 2 || !src) return `${base}" colspan="${2 + x}" rowspan="2">Draft<br>Details</td>`;
  const tip = `${src.note || ''}${src.updated ? ` (updated ${src.updated})` : ''} — click to switch: ${list.map(s => s.name).join(' → ')}`;
  return `${base} click"${on({ click: () => model.cycleDraftSource(year) })} colspan="${2 + x}" rowspan="2" title="${esc(tip)}">Draft Details<br><span class="note">▸ ${esc(src.name)}${src.updated ? ` · ${shortDate(src.updated)}` : ''}</span></td>`;
};
const withBl = html => html.replace(/^<td(?: class="([^"]*)")?/, (m, c) => `<td class="${c ? c + ' ' : ''}bl"`);
const RANKING = new Set(['adrian', 'sleeper', 'ktc', 'diff', 'avg']);
const MODEL_SET = new Set([...MODEL_KEYS, 'weighted', 'avgAll', ...MODEL_CATS.map(c => `c_${c.key}`)]);
const SCALED = new Set([...model.RATING_KEYS, 'avgAll', 'weighted']);
const NUM_EDIT = new Set(['adrian', 'sleeper', 'ktc', 'value', 'floor', 'ceiling', 'room', 'skill', 'news', 'year1', 'year2', 'ppr', 'capital', 'injury', 'ras', 'grade', 'bonus', 'posNeed']);
const TWO_DP = new Set(['ageRate', 'ras', 'grade', 'avgAll', 'weighted']);
const FROZEN = { slot: 'fc', name: 'fc fcm', pos: 'fc', team: 'fc', college: 'fc', nflPick: 'fc fend' };
const SORT_BASE = ['adrian', 'sleeper', 'ktc', 'diff', 'avg', 'nflPick', 'team', 'pos'];
const SORT_LEGACY = ['value', 'floor', 'ceiling', 'room', 'skill', 'age', 'ageRate', 'news', 'year1', 'year2', 'ppr', 'capital', 'injury', 'ras', 'grade', 'bonus', 'posNeed', 'avgAll', 'weighted'];
const SORT_MODEL = ['weighted', 'avgAll', ...MODEL_CATS.filter(c => c.key !== 'scout').map(c => `c_${c.key}`), ...MODEL_KEYS, 'age'];
export const sortables = year => [...SORT_BASE, ...(model.isModelClass(year) ? SORT_MODEL : SORT_LEGACY)];
export const dsLabel = (year, key) => {
  if (model.isModelClass(year)) {
    if (MODEL_LABELS[key]) return MODEL_LABELS[key];
    const cat = MODEL_CATS.find(c => `c_${c.key}` === key);
    if (cat) return `${cat.label} score`;
  }
  return (dsFor(year).find(c => c[0] === key)?.[1]) || (key === 'slot' ? 'Draft' : key);
};

export async function dataSource(year) {
  if (model.myTeam()) await model.prepareGrades(year);
  const info = model.classInfo(year), { rows, weights, sort } = info, isModel = info.isModel, DS = dsFor(year), starts = groupStarts(year), x = ui.college ? 1 : 0;
  const sep = (k, html) => (starts.has(k) ? withBl(html) : html);
  const scales = {};
  if (isModel) for (const k of MODEL_SET) scales[k] = scale3(rows.map(r => r[k]), 5);
  else for (const k of SCALED) scales[k] = scale3(rows.map(r => r[k]));
  scales.diff = scale3(rows.map(r => r.diff), 0);
  const set = (r, k, parse) => text => model.setCell(year, r.key, k, parse ? parse(text) : text.trim());

  const ratingHead = isModel
    ? (() => { // one header cell per category, spanning its columns
        let out = `<td class="b c bl" colspan="2">Overall</td>`, i = 15 + x;
        while (i < DS.length) {
          const cat = DS[i][3];
          if (!cat) break;
          let n = 0; while (DS[i + n] && DS[i + n][3] === cat) n++;
          out += `<td class="b c bl" colspan="${n}">${esc(MODEL_CATS.find(c => c.key === cat).label)}</td>`;
          i += n;
        }
        return out + `<td class="b c bl" colspan="2">Info</td>`;
      })()
    : '<td class="b c" colspan="20">Draft Rating System</td>';
  const groupRow = `<tr class="frozen">${td(year, 'b c fc', 'background:#d9ead3')}
    <td class="b c m fc fcm" colspan="2" rowspan="2">Player</td>${draftHead(year, info, x)}
    <td class="b c m" rowspan="2">ON<br>BOARD</td><td class="b c m" colspan="2" rowspan="2">Draft Board</td>
    <td class="b c m rk" colspan="5" rowspan="2">RANKINGS</td>${ratingHead}</tr>`;
  const total = isModel ? 0 : model.RATING_KEYS.reduce((a, k) => a + weights[k], 0);
  const weightEdit = (path, w, tip) => td(pct(w), 'b r edit', '', on({ value: String(Math.round(w * 1e4) / 100), commit: t => { const x = num(t.replace('%', '')); model.invalidate(); return x == null ? null : [...path, x / 100]; } }) + ` title="${esc(tip)}"`);
  const weightRow = `<tr class="frozen"><td class="b c m fc" rowspan="2">Draft</td>${DS.slice(13 + x).map(([k, , , cat]) => sep(k, (() => {
    if (isModel) {
      if (k.startsWith('c_')) return weightEdit(['class', year, 'catWeights', cat], info.catWeights[cat], 'Category weight: how much this whole category counts toward the overall grade (relative to the other categories)');
      if (MODEL_KEYS.includes(k)) return weightEdit(['class', year, 'weights', k], weights[k], 'Weight inside its category (relative to the other columns in the category)');
      return td();
    }
    if (k === 'avgAll') return td(pct(total), 'b r');
    if (!model.RATING_KEYS.includes(k)) return td();
    return weightEdit(['class', year, 'weights', k], weights[k], 'Weight');
  })())).join('')}</tr>`;
  // Click a header to sort by it (click again to flip the direction).
  const sortable = new Set(sortables(year));
  const nameRow = `<tr class="frozen hdr">${DS.slice(1).map(([k, h]) => {
    const on_ = sort.col === k, can = sortable.has(k);
    const label = esc(h) + (on_ ? `<span class="dir">${sort.dir === 'asc' ? '▲' : '▼'}</span>` : '');
    return sep(k, td(label, `b ${FROZEN[k] || ''}${RANKING.has(k) ? ' rk' : ''}${can ? ' click' : ''}`, '', ` title="${esc((k === 'college' ? 'University' : MODEL_HELP[k] || h) + (can ? ' — click to sort' : ''))}"` + (can ? on({ click: () => model.toggleSort(year, k) }) : '')));
  }).join('')}</tr>`;

  const body = rows.map(r => {
    const round = r.slot === 'UDFA' ? -1 : Number(r.slot.split('.')[0]) - 1;
    const cells = DS.map(([k]) => sep(k, (() => {
      const v = r[k], fz = FROZEN[k] || '';
      switch (k) {
        case 'slot': return td(r.slot, `c ${fz}${round < 0 ? ' udfa' : ''}`, round >= 0 ? roundBg(round + 1) : '');
        case 'name': return td((r.added ? `<span class="x"${on({ click: () => model.removePlayer(year, r.key) })} title="Remove row">×</span>` : '') + withFace(esc(r.name), r.espnId, !!r.team), fz);
        case 'pos': return r.locked ? td(esc(v), fz) : td(esc(v), `${fz} edit${r.edited.has('pos') ? ' ovr' : ''}`, '', on({ value: v || '', commit: t => model.setCell(year, r.key, 'pos', t.trim().toUpperCase()) }));
        case 'team': return r.locked ? td(withLogo(esc(v), v), `b c ${fz}`, teamStyle(v)) : td(withLogo(esc(v), v), `b c ${fz} edit${r.edited.has('team') ? ' ovr' : ''}`, teamStyle(v), on({ value: v || '', list: TEAM_LIST, commit: set(r, 'team') }));
        case 'college': return collegeTd(r.college, fz, true);
        case 'nflPick': return r.locked ? td(esc(v ?? ''), fz) : td(v == null ? '' : (r.pickProjected ? '~' : '') + esc(v), `${fz} edit${r.pickProjected ? ' proj' : ''}${r.edited.has('nflPick') ? ' ovr' : ''}`, '', on({ value: r.pickProjected ? '' : v ?? '', commit: t => model.setCell(year, r.key, 'nflPick', num(t) ?? t.trim()) }) + (r.pickProjected ? ' title="Projected from ESPN prospect rank — the NFL draft has not happened yet"' : ''));
        case 'on': return td(check(r.on), 'c click', '', on({ click: () => model.setCell(year, r.key, 'on', !r.on) }));
        case 'drafted': return td(esc(v), 'c');
        case 'notes': return td(esc(v), 'edit clip', '', on({ value: v || '', commit: set(r, 'notes') }) + (v ? ` title="${esc(v)}"` : ''));
        case 'diff': return td(isNum(v) ? v : '', 'r rk', v ? `background:${scales.diff(v)}` : '');
        case 'avg': return td(fixed(v, 1), 'r rk');
        case 'birthday': return td(usDate(v), 'r edit', '', on({ value: usDate(v), commit: t => model.setCell(year, r.key, 'birthday', t.trim() ? isoDate(t) : '') }));
        case 'age': return td(fixed(v, 1) + (r.ageEst ? '<span class="note">~</span>' : ''), 'r', 'background:#f3f3f3');
        default: {
          if (isModel && MODEL_SET.has(k)) {
            const sub = k.startsWith('c_') || k === 'weighted' || k === 'avgAll';
            const tip = r.why?.[k] ? ` title="${esc(r.why[k])}"` : '';
            const ed = sub ? '' : on({ value: isNum(v) ? String(Math.round(v * 100) / 100) : '', commit: set(r, k, num) });
            return td(fixed(v, 1), `r${sub ? ' b' : ' edit'}${r.edited.has(k) ? ' ovr' : ''}`, isNum(v) ? `background:${scales[k](v)}` : '', ed + tip);
          }
          const text = TWO_DP.has(k) ? fixed(v, 2) : k === 'capital' ? fixed(v, 1) : RANKING.has(k) ? (isNum(v) ? v : '') : loose(v);
          const bg = SCALED.has(k) && isNum(v) ? `background:${scales[k](v)}` : '';
          const ed = NUM_EDIT.has(k) ? on({ value: isNum(v) ? String(v) : '', commit: set(r, k, num) }) : '';
          return td(text, `r${RANKING.has(k) ? ' rk' : ''}${ed ? ' edit' : ''}`, bg, ed);
        }
      }
    })()));
    return `<tr${r.on ? '' : ' class="off"'}>${cells.join('')}</tr>`;
  }).join('');
  const addRow = `<tr>${td('UDFA', 'c udfa fc')}${td('', 'fc fcm edit add', '', on({ value: '', placeholder: 'Add player…', list: model.suggestions(year), commit: t => model.addPlayer(year, t) }))}${td('', 'fc')}${td('', 'fc')}${x ? td('', 'fc') : ''}${td('', 'fc fend')}${DS.slice(5 + x).map(([k]) => sep(k, td('', RANKING.has(k) ? 'rk' : ''))).join('')}</tr>`;
  return table(DS.map(c => c[2]), groupRow + weightRow + nameRow, body + addRow);
}

/* ================= Mock + Real Results ================= */

export async function board(year, kind, idx) {
  await model.prepareGrades(year, kind);
  const b = model.board(year, kind, idx), { cls } = b;
  const g = 0, live = 0, hasDesc = kind === 'mock';
  const C = ui.college ? 1 : 0, CW = 30;
  const widths = [58, 72, 62, 150, ...(C ? [CW] : []), 44, 96, 46, 58, 132, ...(C ? [CW] : []), 84, 36, 96, ...(hasDesc ? [250] : [])];
  const sortKey = cls.sort.col, sortLabel = dsLabel(year, sortKey);
  const val = r => r[sortKey];
  const shade = scale2(b.available.map(val), cls.sort.dir === 'asc');
  const needShade = scale2([0, 10], false);
  const fmtVal = v => (isNum(v) ? (sortKey === 'avg' || sortKey === 'age' ? v.toFixed(1) : Number.isInteger(v) ? String(v) : v.toFixed(2)) : esc(v ?? ''));
  // Mock entry also offers the college pool: picking someone not on the sheet yet adds him to the class.
  const names = [...b.available.map(r => ({ label: r.name, pos: r.pos, college: r.college })), ...(kind === 'mock' ? model.suggestions(year) : [])];
  const nd = b.needs;
  const needTip = nd ? `How badly the drafter needed this position relative to the rest of their own roster (5 = neutral; a team strong everywhere is not penalised). Ranks each roster's top ${Object.entries(nd.starters).map(([p, k]) => `${k} ${p}`).join(' / ')} from the ${nd.season} season by points per game (missed games count against)${nd.usesValue ? ' and by current dynasty value' : ''}. The grade moves about one step for every 3–5 points of need.` : '';
  const roomTip = (p) => p.room ? `${esc(p.owner)} ${p.pos} room going in: ${p.room.ppg.toFixed(1)} PPG (${ordinal(p.room.ppgRank)} of ${nd.teams.size})${p.room.valueRank ? `, dynasty value ${ordinal(p.room.valueRank)}` : ''}` : '';
  const nowTip = p => p.now ? `Re-draft rank today: ${p.now.rank} (went ${p.pickNo}). Dynasty value ${p.now.value || '—'} (${ordinal(p.now.valueRank)} in class), ${p.now.ppg.toFixed(1)} pts per game played since (${ordinal(p.now.ppgRank)})` : '';

  const head = `<tr class="frozen"><td class="b c" colspan="3">Pick Details${b.order.projected ? ' <span class="note">(projected order)</span>' : ''}</td><td class="b c bl" colspan="${5 + C + g + live}">Mock Draft</td><td class="b c bl${hasDesc ? '' : ' br2'}" colspan="${4 + C}">Available</td>${hasDesc ? '<td class="b c m bl2" rowspan="2">Description</td>' : ''}</tr>
    <tr class="frozen hdr">${['Pick', 'Drafter', 'Via'].map(h => td(h, 'b')).join('')}${td('Proj', 'b bl')}${C ? td('', 'b', '', ' title="School"') : ''}${td('Pos', 'b')}${td('Team', 'b')}${td('Need', 'b', '', ` title="${esc(needTip)}"`)}${td('Grade', 'b', '', ` title="${b.hindsight ? 'Live: where the player would go in a re-draft today (dynasty value + production since) vs. where he went, adjusted for the positional need at draft time' : 'Pick vs. board rank, adjusted for positional need'}"`)}${td('Player', 'b bl')}${C ? td('', 'b', '', ' title="School"') : ''}${td(`<span class="dd"><span>${esc(sortLabel)}</span><span class="dir">${cls.sort.dir === 'asc' ? '▲' : '▼'}</span><span class="caret">▾</span></span>`, 'b clip click', '', ` title="Sort by — click to change"` + on({ menu: sortables(year).map(k => ({ label: dsLabel(year, k), on: k === sortKey, pick: () => model.toggleSort(year, k) })) }))}${['pos', 'Pos', 'team', 'Team'].reduce((a, v, i, r) => i % 2 ? a : a + td(r[i + 1] + (sortKey === v ? ` <span class="dir">${cls.sort.dir === 'asc' ? '▲' : '▼'}</span>` : ''), 'b click', '', ` title="Sort by ${r[i + 1]}"` + on({ click: () => model.toggleSort(year, v) })), '')}</tr>`;

  const n = Math.max(b.rows.length + 6, b.available.length + 2);
  const myName = model.myTeam() ? ownerName(current(), model.myTeam()) : null;   // your picks get a highlight border
  let body = '';
  for (let i = 0; i < n; i++) {
    const p = b.rows[i], a = b.available[i];
    let left;
    if (p) {
      const proj = kind === 'mock'
        ? td(withFace(esc(p.player), p.espnId, !!p.team), 'bl edit', '', on({ value: p.player, list: names, ordered: true, commit: t => { const nm = t.trim(); if (nm && !cls.byName.has(norm(nm))) model.addPlayer(year, nm); return [...b.path, 'picks', p.label, nm || null]; } }))
        : td(withFace(esc(p.player), p.espnId, !!p.team), 'bl');
      const mine = myName && p.owner === myName, hl = (h, c) => (mine ? h.replace(/^<td(?: class="([^"]*)")?/, (m, k) => `<td class="${k ? k + ' ' : ''}${c}"`) : h);
      left = hl(td(p.label, 'c', roundBg(p.round)), 'mine mineL') + hl(owner(p.owner), 'mine') + hl(p.via === '-' ? td('-') : owner(p.via), 'mine mineR') + proj + (C ? (p.player ? collegeTd(p.college, '', true) : td()) : '') + td(esc(p.pos)) + td(withLogo(esc(p.team), p.team), 'b c', teamStyle(p.team))
        + td(isNum(p.need) ? p.need.toFixed(1) : '', 'r', isNum(p.need) ? `background:${needShade(p.need)}` : '', p.room ? ` title="${roomTip(p)}"` : '')
        + td(p.grade, 'b c', '', p.now ? ` title="${esc(nowTip(p))}"` : '')
        ;
    } else {
      left = td('UDFA', 'udfa') + td() + td() + td('', 'bl') + td().repeat(4 + C + g + live);
    }
    const right = a
      ? td(withFace(esc(a.name), a.espnId, !!a.team), 'bl clip') + (C ? collegeTd(a.college, '', true) : '') + td(fmtVal(val(a)), 'r', isNum(val(a)) ? `background:${shade(val(a))}` : '') + td(esc(a.pos)) + td(withLogo(esc(a.team), a.team), 'b c', teamStyle(a.team))
      : td('', 'bl') + td().repeat(3 + C);
    const desc = hasDesc && i === 0 ? td(esc(b.description), 'bl2 desc edit', '', ` rowspan="${n}"` + on({ value: b.description, area: true, commit: t => [...b.path, 'description', t] })) : '';
    body += `<tr>${left}${right}${desc}</tr>`;
  }
  return table(widths, head, body);
}
const ordinal = n => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`;

/* ================= Draft Order ================= */

const RULE_BG = r => (r === 'Champion' ? '#93c47d' : r === 'Toilet Bowl Loser' ? '#e06666' : /excluding champion/.test(r) ? '#d9ead3' : /non-toilet/.test(r) ? '#ffe599' : '#f4cccc');
const ROUND_FILL = ['#b7e1cd', '#ffe599', '#f4c7c3', '#efefef', '#cfe2f3', '#d9d2e9'];


/* ---- League payouts (rulebook section 10): buy-in, pool, payout options, rounding ---- */
const PAYOUT_OPTIONS = [
  { champ: 65, second: 20, third: 10, pf: 5, weekly: 0, note: 'Champion 65 · Runner-up 20 · Third 10 · Most PF 5' },
  { champ: 85, second: 10, third: 5, pf: 0, weekly: 0, note: 'Champion 85 · Runner-up 10 · Third 5' },
  { champ: 65, second: 10, third: 5, pf: 5, weekly: 1, note: 'Weekly high scorer 1% per week' },
  { champ: 70, second: 10, third: 0, pf: 5, weekly: 1, note: 'Weekly high scorer 1% per week' },
  { champ: 60, second: 10, third: 5, pf: 0, weekly: 5 / 3, note: 'Weekly high scorer 1⅔% per week' },
  { champ: 60, second: 10, third: 0, pf: 0, weekly: 2, note: 'Weekly high scorer 2% per week (weeks 1-15)' },
];
const BUYIN_SCHEDULE = [['2027-28', 40], ['2028-29', 50], ['2029-30', 65], ['2030-31', 80], ['2031-32', 100], ['2032-33', 120], ['2033-34', 140], ['2034-35', 155], ['2035-36', 175], ['2036-37', 200]];
const tenth = v => Math.round(v * 10) / 10;                       // payouts are rounded to a tenth of a dollar
const usd = v => (v < 0 ? '−' : '') + `$${Math.abs(Math.round(v * 100) / 100).toFixed(Number.isInteger(v) ? 0 : Number.isInteger(Math.round(v * 10) / 10) && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 ? 1 : 2)}`;
// What each place pays for a pool; whatever rounding leaves over goes to the champion (rule 10.g).
export function payouts(opt, pool, weeks) {
  const o = PAYOUT_OPTIONS[opt];
  const paid = { champ: tenth(pool * o.champ / 100), second: tenth(pool * o.second / 100), third: tenth(pool * o.third / 100), pf: tenth(pool * o.pf / 100), week: tenth(pool * o.weekly / 100) };
  const total = paid.champ + paid.second + paid.third + paid.pf + paid.week * weeks;
  const left = tenth(pool - total);
  return { o, paid, total, left, champ: tenth(paid.champ + left) };
}
function payoutRows(year) {
  const lg = current(), teams = lg.league.total_rosters || 10, weeks = (lg.league.settings.playoff_week_start || 16) - 1;
  const buyin = Number(store.get(['payout', year, 'buyin'], 0)) || 0, opt = Math.min(PAYOUT_OPTIONS.length - 1, Math.max(0, Number(store.get(['payout', year, 'option'], 0)) || 0));
  const pool = buyin * teams, P = payouts(opt, pool, weeks), o = P.o, season = `${year}-${String(year + 1).slice(2)}`;
  const sug = BUYIN_SCHEDULE.find(x => x[0] === season);
  const c = (html, span, cls = '', style = '', extra = '') => td(html, cls, style, ` colspan="${span}"${extra}`);
  const lab = (t, cls = '') => c(t, 2, `b ${cls}`.trim());
  const rows = [];
  rows.push(c(`League Payouts — ${season} season <span class="note">(buy-ins start with 2027-28; $0 until then; ${ruleLink('10.g', 'rules 10.f-g')})</span>`, 7, 'b c', 'background:#d9ead3'));
  rows.push(lab('Buy-in per team') + c(usd(buyin), 2, 'r edit b', '', on({ value: String(buyin), commit: t => { const v = num(t.replace('$', '')); return v == null || v < 0 ? null : ['payout', year, 'buyin', v]; } })) + c(sug ? `Rulebook schedule suggests ${usd(sug[1])} for ${season}. Due before the rookie draft.` : 'Rulebook schedule starts at $40 for 2027-28', 3, 'note clip'));
  rows.push(lab('Prize pool') + c(usd(pool), 2, 'r b') + c(`${usd(buyin)} × ${teams} teams`, 3, 'note'));
  rows.push(lab('Payout option') + c(`Option ${opt + 1}`, 2, 'c b click', 'background:#fff2cc', on({ click: () => store.set(['payout', year, 'option'], (opt + 1) % PAYOUT_OPTIONS.length) })) + c(`${esc(o.note)} <span class="note">(click to switch)</span>`, 3, 'clip'));
  rows.push(c('Place', 2, 'b c') + c('Share', 2, 'b c') + c('Pays', 3, 'b c'));
  const place = (name, pct, amount, detail = '') => c(name, 2) + c(`${Number(pct.toFixed(2))}%`, 2, 'r') + c(`${usd(amount)}${detail}`, 3, 'r');
  rows.push(place('Champion', o.champ, P.champ, P.left ? ` <span class="note">(incl. ${usd(P.left)} rounding)</span>` : ''));
  rows.push(place('Runner-up', o.second, P.paid.second));
  rows.push(place('Third place', o.third, P.paid.third));
  rows.push(place('Most PF (regular season)', o.pf, P.paid.pf));
  rows.push(place(`Weekly high scorer × ${weeks}`, o.weekly * weeks, P.paid.week * weeks, ` <span class="note">(${usd(P.paid.week)} a week)</span>`));
  rows.push(lab('Total paid') + c(`${Number((o.champ + o.second + o.third + o.pf + o.weekly * weeks).toFixed(2))}%`, 2, 'r b') + c(usd(P.total + P.left), 3, 'r b'));
  rows.push(c('All payout options (share of the pool)', 7, 'b c', 'background:#efefef'));
  rows.push(lab('Option') + td('Champ', 'b c') + td('2nd', 'b c') + td('3rd', 'b c') + td('Most PF', 'b c') + td('Weekly high scorer', 'b c'));
  PAYOUT_OPTIONS.forEach((x, i) => rows.push(c(`Option ${i + 1}`, 2, i === opt ? 'b' : '', i === opt ? 'background:#fff2cc' : '') + td(`${x.champ}%`, 'r') + td(x.second ? `${x.second}%` : '', 'r') + td(x.third ? `${x.third}%` : '', 'r') + td(x.pf ? `${x.pf}%` : '', 'r') + td(x.weekly ? `${Number(x.weekly.toFixed(2))}% a week (${Number((x.weekly * weeks).toFixed(1))}% in all)` : '', 'clip')));
  rows.push(c('Payouts round to a tenth of a dollar; leftovers go to the champion. Ties split evenly, extra dollars to random tied teams (SleeperSafe).', 7, 'note'));
  rows.push(c('No refunds after the rookie draft; unpaid teams cannot draft or trade. Trading your own future 1st needs a ⅛ buy-in deposit.', 7, 'note'));
  rows.push(c('Suggested buy-ins, 2027-28 to 2036-37 (the commissioner can move it ±25%):', 7, 'b c', 'background:#efefef'));
  for (let i = 0; i < 5; i++) { const a = BUYIN_SCHEDULE[i], b = BUYIN_SCHEDULE[i + 5]; rows.push(c(a[0], 2) + c(usd(a[1]), 2, 'r') + c(b[0], 1, '') + c(usd(b[1]), 2, 'r')); }
  return rows;
}

export function draftOrderView(year) {
  const o = model.draftOrder(year), future = year >= upcomingClass() ? model.futureOwnership(year) : [];
  const basis = o.basis, rules = basis?.order || [];
  const RW = [30, 44, 84, 44, 56, 70, 70, 290];
  const widths = [51, 84, 84, 62, 4, 84, 84, 84, ...(basis ? RW : []), ...future.flatMap(() => [30, 51, 84, 84])];
  const gap = '<td class="gap"></td>';
  const ruleHead = basis ? `${gap}<td class="b c" colspan="7">Draft Order Rule — ${basis.season} season <span class="note">(seed, record, PF and Max PF are regular season only)</span>${basis.decided ? '' : ' <span class="note">(standings so far; champion and toilet-bowl loser assumed from seeds)</span>'}</td>` : '';
  const ruleCols = basis ? gap + ['Pick', 'Team', 'Seed', 'Record', 'PF', 'Max PF', 'RULE'].map(h => td(h, 'b c')).join('') : '';
  const head = `<tr class="frozen"><td class="b c" colspan="4">Pick Ownership <span class="note">updated ${state.loadedAt ? state.loadedAt.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</span></td><td class="fz"></td><td class="b c" colspan="3">Current Pick Order${o.projected ? ' <span class="note">(projected)</span>' : ''}</td>${ruleHead}${future.map(f => `${gap}<td class="b c" colspan="3">${yy(f.season)} Pick Ownership</td>`).join('')}</tr>
    <tr class="frozen hdr">${td('Round', 'b c')}${td('Owner', 'b c')}${td('Original', 'b c')}${td('Forfeited', 'b c', '', ' title="Tick a pick that was forfeited (rule 4). It is struck through and ignored by the trade calculator."')}<td class="fz"></td>${td('Pick', 'b c')}${td('Owner', 'b c')}${td('Original', 'b c')}${ruleCols}${future.map(() => `${gap}${td('Round', 'b c')}${td('Owner', 'b c')}${td('Original', 'b c')}`).join('')}</tr>`;
  // When Sleeper already has the real order, flag any slot where it differs from what the rule gives.
  const pay = basis ? payoutRows(year) : [];
  const body = o.picks.map((p, i) => {
    const end = p.slot === o.teams && p.round < o.rounds ? ' dbl' : '';
    const fill = ROUND_FILL[(p.round - 1) % ROUND_FILL.length];
    let rule = '';
    if (basis) {
      const r = rules[i];
      if (!r) rule = gap + (pay[i - 11] ?? td().repeat(7));
      else {
        const off = !o.projected && o.picks[i].original !== r.name;
        rule = gap + td(`1.${String(i + 1).padStart(2, '0')}`, 'c', roundBg(1)) + owner(r.name, off ? 'i' : '') + td(r.seed, 'c') + td(`${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}`, 'c')
          + td(r.pf.toFixed(2), 'r') + td(r.mpf.toFixed(2), 'r b') + td(esc(r.rule) + (off ? ' — Sleeper order differs' : ''), 'clip', `background:${RULE_BG(r.rule)}`, ` title="${esc(r.rule)}"`);
      }
    }
    const fut = future.map(f => {
      const r = f.rows[i];
      if (!r) return gap + td().repeat(3);
      const e = (i + 1) % o.teams === 0 && i + 1 < f.rows.length ? ' dbl' : '';
      return `${gap}${td(r.round, `c${e}`, `background:${ROUND_FILL[(r.round - 1) % ROUND_FILL.length]}`)}${owner(r.owner, `i${e}`)}${owner(r.original, e.trim())}`;
    }).join('');
    const fx = model.isForfeited(year, p) ? ' forf' : '';
    return `<tr>${td(p.round, `c${end}${fx}`, `background:${fill}`)}${owner(p.owner, `i${end}${fx}`)}${owner(p.original, `${end.trim()}${fx}`)}${td(check(!!fx), `c click${end}`, '', on({ click: () => model.toggleForfeit(year, p) }) + ' title="Forfeited pick"')}<td class="fz"></td>${td(p.slot === 1 ? `<u>${p.label}</u>` : p.label, `c${end}${fx}`, roundBg(p.round))}${owner(p.owner, `${end.trim()}${fx}`)}${p.original === p.owner ? td('', `${end.trim()}${fx}`) : owner(p.original, `${end.trim()}${fx}`)}${rule}${fut}</tr>`;
  }).join('');
  return table(widths, head, body);
}

/* ================= Predictions ================= */


export async function predictionsView(season) {
  const lg = leagueFor(season);
  await loadMatchups(lg);
  const p = model.predictions(lg), n = p.owners.length, W = Math.max(12, p.weeks.length + 1);
  const grid = [];
  const put = (r, c, html) => { (grid[r] = grid[r] || [])[c] = html; };
  const span = (r, c, k, html) => { put(r, c, html); for (let i = 1; i < k; i++) put(r, c + i, ''); };

  // Real, Composite and Predicted standings side by side: rank, team, record, win %.
  const standing = (c0, title, list) => {
    const s = scale3(list.map(x => x.pct));
    span(0, c0, 4, td(title, 'b c hd', '', ' colspan="4"'));
    ['Rank', 'Team', 'Record', 'Win Perc'].forEach((h, i) => put(1, c0 + i, td(h, 'b clip hd')));
    list.forEach((x, i) => {
      const style = i < (lg.league.settings.playoff_teams || 4) ? 'b' : i >= n - 4 ? 'i' : '';
      put(2 + i, c0, td(i + 1, `c ${style}`));
      put(2 + i, c0 + 1, owner(x.name));
      put(2 + i, c0 + 2, td(x.w + x.l ? `${x.w}-${x.l}` : '', 'c'));
      put(2 + i, c0 + 3, td(pct(x.pct), 'r', isNum(x.pct) ? `background:${s(x.pct)}` : ''));
    });
  };
  standing(0, 'Real', p.realRank); standing(4, 'Composite', p.compRank); standing(8, 'Predicted', p.projRank);
  const FROZEN_ROWS = n + 2;

  // Schedule grid: one row per team, one column per week, showing the opponent.
  // Green / red = real result; italic tint = your pick; ✓ / ✗ = whether the pick was right. Click a cell to pick.
  const s0 = FROZEN_ROWS + 1;
  const a = p.accuracy;
  span(s0, 0, 1, td('<b>Schedule</b> <span class="note">W/L = row team</span>', 'clip', '', ' colspan="3"')); put(s0, 1, ''); put(s0, 2, '');
  put(s0, 4, td('<i><u>Predictions</u></i>', 'gold l', 'background:#ffff00'));
  put(s0, 5, td(`${a.right}-${a.wrong}`, 'b r gold', 'background:#ffff00'));
  put(s0, 6, td(pct(a.pct), 'b gold rr', isNum(a.pct) ? `background:${scale3([0, 1], 0.5)(a.pct)}` : ''));
  put(s0 + 1, 0, td('Team', 'b hd fc fcm'));
  p.weeks.forEach((wk, i) => put(s0 + 1, i + 1, td(esc(wk.title.replace('Week ', '').replace(' - PLAYOFF ', ' · P')), 'b c hd', '', ` title="${esc(wk.title)}"`)));
  p.owners.forEach((o, ri) => {
    put(s0 + 2 + ri, 0, owner(o.name, 'b fc fcm'));
    p.weeks.forEach((wk, i) => {
      const g = wk.games.find(x => x.t1 === o.rosterId || x.t2 === o.rosterId);
      if (!g) return put(s0 + 2 + ri, i + 1, td());
      const opp = g.t1 === o.rosterId ? g.t2 : g.t1, me = o.rosterId;
      const played = g.winner != null;
      let bg = '', mark = '', pre = '', cls = 'c click';
      if (played) {
        bg = g.winner === me ? '#d9ead3' : '#f4cccc';
        if (g.pick != null) mark = g.pick === g.winner ? ' <span class="up">✓</span>' : ' <span class="down">✗</span>';
      } else if (g.pick != null) { bg = g.pick === me ? '#eaf5e6' : '#fbe6e4'; cls += ' i'; pre = g.pick === me ? '<b class="up">W</b> · ' : '<b class="down">L</b> · '; }
      const tip = played ? ` title="${esc(p.names.get(g.t1))} ${g.p1.toFixed(2)} – ${g.p2.toFixed(2)} ${esc(p.names.get(g.t2))}"` : ' title="Click to predict this game"';
      put(s0 + 2 + ri, i + 1, td(pre + esc(p.names.get(opp) || '') + mark, cls, bg ? `background:${bg}` : '', tip + on({ click: () => model.setPick(lg, wk.week, g.key, g.pick === me ? opp : g.pick === opp ? null : me) })));
    });
  });
  const total = s0 + 2 + p.owners.length;
  const rowsHtml = (from, to) => { let out = ''; for (let i = from; i < to; i++) { let tr = ''; for (let c = 0; c < W; c++) { const cell = grid[i]?.[c]; tr += cell === undefined ? td() : cell; } out += `<tr>${tr}</tr>`; } return out; };
  return table(Array.from({ length: W }, () => 84), '', rowsHtml(0, total + 1));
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
