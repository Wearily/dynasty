// Edit distance between two short strings (to join a misspelt name in the sheet to the same player in the feed).
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// "KC Concepcion Jr." and "kc concepcion" are the same player.
export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9 ]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim();

export const isNum = v => typeof v === 'number' && Number.isFinite(v);
export const num = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
export const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export const fixed = (v, d) => (isNum(v) ? v.toFixed(d) : '');
// Sheets "0.0#": at least one decimal, at most two.
export const loose = v => (isNum(v) ? (Math.round(v * 100) % 10 ? v.toFixed(2) : v.toFixed(1)) : '');
export const pct = v => (isNum(v) ? (v * 100).toFixed(2) + '%' : '');
export const pickLabel = (round, slot) => `${round}.${String(slot).padStart(2, '0')}`;
export const yy = year => `'${String(year).slice(2)}`;
export const usDate = iso => {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso || '');
  return m ? `${+m[2]}/${+m[3]}/${m[1]}` : '';
};
export const isoDate = s => {
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s).trim());
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  m = /^\d{4}-\d\d-\d\d$/.exec(String(s).trim());
  return m ? m[0] : null;
};

/* ---- colour scales (the sheet's conditional-format gradients) ---- */
const RED = [230, 124, 115], WHITE = [255, 255, 255], GREEN = [87, 187, 138];
const mix = (a, b, t) => `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(',')})`;
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// red → white → green; mid is the median unless given.
export function scale3(values, mid) {
  const v = values.filter(isNum);
  if (!v.length) return () => '';
  const lo = Math.min(...v), hi = Math.max(...v), m = mid ?? median(v);
  return x => {
    if (!isNum(x)) return '';
    if (x <= m) return mix(RED, WHITE, m === lo ? 1 : Math.max(0, (x - lo) / (m - lo)));
    return mix(WHITE, GREEN, hi === m ? 0 : Math.min(1, (x - m) / (hi - m)));
  };
}
// green at the low end fading to white (the Available list's value column), or reversed.
export function scale2(values, lowIsGreen = true) {
  const v = values.filter(isNum);
  if (!v.length) return () => '';
  const lo = Math.min(...v), hi = Math.max(...v);
  return x => {
    if (!isNum(x)) return '';
    const t = hi === lo ? 0 : (x - lo) / (hi - lo);
    return lowIsGreen ? mix(GREEN, WHITE, t) : mix(WHITE, GREEN, t);
  };
}

/* ---- NFL teams: Sleeper abbreviation → nickname, and the sheet's cell colours ---- */
export const TEAM_NAME = {
  ARI: 'Cardinals', ATL: 'Falcons', BAL: 'Ravens', BUF: 'Bills', CAR: 'Panthers', CHI: 'Bears', CIN: 'Bengals', CLE: 'Browns',
  DAL: 'Cowboys', DEN: 'Broncos', DET: 'Lions', GB: 'Packers', HOU: 'Texans', IND: 'Colts', JAX: 'Jaguars', KC: 'Chiefs',
  LAC: 'Chargers', LAR: 'Rams', LV: 'Raiders', MIA: 'Dolphins', MIN: 'Vikings', NE: 'Patriots', NO: 'Saints', NYG: 'Giants',
  NYJ: 'Jets', PHI: 'Eagles', PIT: 'Steelers', SEA: 'Seahawks', SF: '49ers', TB: 'Buccaneers', TEN: 'Titans', WAS: 'Commanders',
};
const TEAM_COLOR = {
  '49ers': ['#ff0000', '#e69138'], Bears: ['#073763', '#ff9900'], Bengals: ['#ff9900', '#000000'], Bills: ['#1155cc', '#ff0000'],
  Broncos: ['#ff9900', '#0000ff'], Browns: ['#b45f06', '#ffffff'], Buccaneers: ['#ff0000', '#000000'], Cardinals: ['#cc0000', '#ffffff'],
  Chargers: ['#4a86e8', '#ffff00'], Chiefs: ['#ff0000', '#ffff00'], Colts: ['#1155cc', '#ffffff'], Commanders: ['#990000', '#ffff00'],
  Cowboys: ['#0000ff', '#999999'], Dolphins: ['#46bdc6', '#ff9900'], Eagles: ['#38761d', '#ffffff'], Falcons: ['#000000', '#ff0000'],
  Giants: ['#0000ff', '#ff0000'], Jaguars: ['#3d85c6', '#e69138'], Jets: ['#274e13', '#ffffff'], Lions: ['#4a86e8', '#ffffff'],
  Packers: ['#38761d', '#ffff00'], Panthers: ['#6d9eeb', '#000000'], Patriots: ['#1c4587', '#ff0000'], Raiders: ['#000000', '#999999'],
  Rams: ['#1155cc', '#ffff00'], Ravens: ['#351c75', '#ffff00'], Saints: ['#f1c232', '#000000'], Seahawks: ['#1c4587', '#00ff00'],
  Steelers: ['#ffff00', '#000000'], Texans: ['#1c4587', '#ff0000'], Titans: ['#073763', '#a4c2f4'], Vikings: ['#674ea7', '#ffff00'],
};
export const teamStyle = name => {
  // With logos on, the Rams' blue logo needs their gold cell (blue text) to read.
  if (ui.faces && name === 'Rams') return 'background:#ffd100;color:#003594';
  const c = TEAM_COLOR[name];
  return c ? `background:${c[0]};color:${c[1]}` : '';
};

/* ---- pick grade: how far past (or before) the board rank a player went ---- */
// `adjust` shifts the gap in picks: filling a real positional need is worth up to +3, a luxury pick up to −3.
export function grade(pickNo, rank, adjust = 0) {
  if (!isNum(pickNo) || !isNum(rank)) return '';
  const d = Math.round(pickNo - rank + adjust);
  if (d <= -15) return 'F';
  if (d <= -12) return 'D';
  if (d <= -9) return 'C−';
  if (d <= -6) return 'C';
  if (d <= -3) return 'C+';
  if (d <= -1) return 'B−';
  if (d === 0) return 'B';
  if (d <= 2) return 'B+';
  if (d <= 3) return 'A−';
  if (d <= 7) return 'A';
  return 'A+';
}

/* ---- Player faces and NFL logos (ESPN CDN), toggled from the top bar ---- */
export const ui = { faces: (() => { try { return localStorage.getItem('dynasty.faces') === '1'; } catch { return false; } })() };
export const setFaces = on => { ui.faces = on; try { localStorage.setItem('dynasty.faces', on ? '1' : '0'); } catch {} };
const CDN = 'https://a.espncdn.com/i';
const NICK_ABBR = Object.fromEntries(Object.entries(TEAM_NAME).map(([a, n]) => [n, a]));
const LOGO_ABBR = { WAS: 'wsh' };
const DARK_LOGO = new Set(['NYJ']); // the standard logo blends into the team's cell colour

// html: already-escaped cell text. Adds the image on the left inside the same cell.
export function withFace(html, espnId, hasTeam = true, force = false) {
  if (!ui.faces && !force) return html;
  const order = hasTeam ? 'nfl,college-football' : 'college-football,nfl';
  const img = espnId ? `<img class="face" loading="lazy" alt="" data-id="${espnId}" data-order="${order}" data-step="0" src="${CDN}/headshots/${order.split(',')[0]}/players/full/${espnId}.png">` : '<span class="face"></span>';
  return `<span class="wi">${img}<span class="wt">${html}</span></span>`;
}
export function withLogo(html, team, force = false) {
  const abbr = NICK_ABBR[team] || (TEAM_NAME[team] ? team : null);
  if ((!ui.faces && !force) || !abbr) return html;
  const url = `${CDN}/teamlogos/nfl/${DARK_LOGO.has(abbr) ? '500-dark' : '500'}/${(LOGO_ABBR[abbr] || abbr).toLowerCase()}.png`;
  const icon = `<img class="logo" loading="lazy" alt="" src="${url}">`;
  return `<span class="wi">${icon}<span class="wt">${html}</span></span>`;
}

/* ---- University column (ESPN college logos + school colours), toggled from the top bar ---- */
ui.college = (() => { try { return localStorage.getItem('dynasty.college') === '1'; } catch { return false; } })();
export const setCollege = on => { ui.college = on; try { localStorage.setItem('dynasty.college', on ? '1' : '0'); } catch {} };
const ckey = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const COLLEGE_ALIAS = { 'miami fl': 'miami', 'miami florida': 'miami', 'miami oh': 'miami oh', 'ole miss': 'ole miss', usc: 'usc', lsu: 'lsu', 'texas am': 'texas am', 'pitt': 'pittsburgh', 'uconn': 'connecticut', 'umass': 'massachusetts', 'unlv': 'unlv', 'ucf': 'ucf', 'smu': 'smu', 'tcu': 'tcu', 'byu': 'byu', 'nc state': 'nc state', 'north carolina state': 'nc state', 'southern california': 'usc', 'central florida': 'ucf', 'mississippi': 'ole miss', 'louisiana state': 'lsu' };
let collegeIndex = null;
export function collegeInfo(name, list) {
  if (!name || !list) return null;
  if (!collegeIndex) {
    collegeIndex = new Map(list.map(t => [`#${t.id}`, t]));
    for (const t of list) for (const k of [t.abbr, t.short, t.name, t.loc]) if (k && !collegeIndex.has(ckey(k))) collegeIndex.set(ckey(k), t);
  }
  const k = ckey(name);
  return collegeIndex.get(k) || collegeIndex.get(COLLEGE_ALIAS[k]) || null;
}
// Text colour that reads on the school's background: the school's second colour when it has enough contrast, else black or white.
const lum = hex => { const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export function collegeStyle(t) {
  if (!t) return '';
  const bg = t.color, fg = t.alt && contrast(bg, t.alt) >= 3 ? t.alt : lum(bg) > 0.4 ? '000000' : 'ffffff';
  return `background:#${bg};color:#${fg}`;
}
export const collegeLogo = (name, list) => { const t = collegeInfo(name, list); return t ? `${CDN}/teamlogos/ncaa/500/${t.id}.png` : null; };
export function collegeCell(name, list, compact = false) {
  const t = collegeInfo(name, list);
  if (!t && compact) return { html: '–', style: '', title: 'No College' };
  if (!t) { const raw = String(name || ''); return { html: raw && !raw.startsWith('#') ? esc(raw) : 'No College', style: '', title: '' }; }
  const text = esc(t.loc);
  if (compact) return { html: ui.faces ? `<img class="logo clg" loading="lazy" alt="" src="${CDN}/teamlogos/ncaa/500/${t.id}.png">` : esc(t.abbr), style: '', title: t.loc };
  const logo = ui.faces ? `<img class="logo clg" loading="lazy" alt="" src="${CDN}/teamlogos/ncaa/500/${t.id}.png">` : '';
  return { html: logo ? `<span class="wi">${logo}<span class="wt">${text}</span></span>` : text, style: collegeStyle(t), title: t.loc };
}
