// The sheet's formulas, fed by Sleeper + data files + hand-entered cells.
import { state, current, leagueFor, ownerName, ownerOrder, lastWeek, scoredThrough, teamNick } from './data.js';
import * as store from './store.js';
import { norm, isNum, num, mean, pickLabel, grade } from './util.js';

/* ================= Data Source ================= */

export const RATING_KEYS = ['value', 'floor', 'ceiling', 'room', 'skill', 'ageRate', 'news', 'year1', 'year2', 'ppr', 'capital', 'injury', 'ras', 'grade', 'bonus', 'posNeed'];
const ASC = new Set(['slot', 'name', 'pos', 'team', 'nflPick', 'drafted', 'adrian', 'sleeper', 'ktc', 'avg', 'age', 'birthday', 'notes']);
const SEED_SORT = { AVG: 'avg', 'Weighted Exlude Empties': 'weighted' };

const latestSeedClass = () => {
  const ys = Object.keys(state.seed.classes).sort();
  return state.seed.classes[ys[ys.length - 1]];
};

export function classWeights(year) {
  const base = (state.seed.classes[year] || latestSeedClass()).weights;
  const out = {};
  for (const k of RATING_KEYS) out[k] = store.get(['class', year, 'weights', k], base[k] ?? 0);
  return out;
}
export function classSort(year) {
  const saved = store.get(['class', year, 'sort']);
  if (saved) return saved;
  const s = state.seed.classes[year]?.sort;
  return s && SEED_SORT[s.col] ? { col: SEED_SORT[s.col], dir: s.dir } : { col: 'avg', dir: 'asc' };
}
export function toggleSort(year, col) {
  const cur = classSort(year);
  const dir = cur.col === col ? (cur.dir === 'asc' ? 'desc' : 'asc') : (ASC.has(col) ? 'asc' : 'desc');
  store.set(['class', year, 'sort'], { col, dir });
}

const draftCapital = pick => {
  if (!isNum(pick) || pick <= 0) return null;
  const v = Math.round((50 + 50 * (1 - Math.log(pick) / Math.log(257))) * 10) / 100;
  return v || null;
};
const ageAt = (birthday, year) => {
  if (!birthday) return null;
  const age = (Date.UTC(year, 8, 1) - Date.parse(birthday)) / 864e5 / 365;
  return Number.isFinite(age) && age <= 30 && age > 0 ? age : null;
};
const ageRate = age => {
  if (age == null || age <= 20) return null;
  return age >= 26 ? 1 : 10 - (age - 20) * 1.5;
};

const cache = new Map();
export const invalidate = () => cache.clear();

export function classInfo(year) {
  year = Number(year);
  if (cache.has(year)) return cache.get(year);
  const seedClass = state.seed.classes[year];
  const nfl = state.nflDraft[year];
  const sleeperClass = state.classPlayers.get(year) || new Map();
  const lg = leagueFor(year);
  const byId = new Map(state.players.map(p => [p.id, p]));
  const edits = store.get(['class', year, 'rows'], {});
  const weights = classWeights(year);

  // Who is on the sheet: the saved rows, every skill player in the NFL draft file, anyone taken in the league draft, anyone typed in.
  const src = new Map();
  const touch = (name, part) => {
    const key = norm(name);
    if (!key) return;
    if (!src.has(key)) src.set(key, { key, name });
    Object.assign(src.get(key), part);
  };
  for (const p of seedClass?.players || []) touch(p.name, { seed: p });
  for (const p of nfl?.players || []) if (p.pos !== 'FB' || src.has(norm(p.name))) touch(p.name, { nfl: p });
  for (const pk of lg?.picks || []) {
    const name = `${pk.metadata?.first_name || ''} ${pk.metadata?.last_name || ''}`.trim();
    touch(name, { pick: pk });
  }
  for (const name of store.get(['class', year, 'added'], [])) touch(name, { added: true });

  const teams = lg?.league.total_rosters || current().league.total_rosters || 10;
  const rounds = lg?.draft?.settings?.rounds || (seedClass && year < current().season ? 3 : current().league.settings.draft_rounds) || 4;

  const rows = [];
  for (const s of src.values()) {
    const seed = s.seed || {}, ed = edits[s.key] || {}, nd = s.nfl;
    const sp = (s.pick && byId.get(s.pick.player_id)) || sleeperClass.get(s.key);
    const pick = (k, ...rest) => { for (const v of [ed[k], ...rest]) if (v !== undefined && v !== null && v !== '') return v; return null; };
    const r = { key: s.key, name: seed.name || nd?.name || sp?.name || s.name, added: !!s.added && !s.seed && !s.nfl && !s.pick };
    r.pos = pick('pos', nd?.pos, seed.pos, sp?.pos, s.pick?.metadata?.position);
    r.team = pick('team', nd?.team, seed.team, teamNick(sp?.team), teamNick(s.pick?.metadata?.team));
    r.nflPick = pick('nflPick', nd?.overall, seed.nflPick);
    r.pickProjected = r.nflPick == null && nfl?.state === 'pre' && isNum(nd?.espnRank);
    if (r.pickProjected) r.nflPick = nd.espnRank;
    r.on = pick('on', seed.on) ?? true;
    r.drafted = s.pick ? pickLabel(s.pick.round, s.pick.draft_slot) : null;
    r.available = !r.drafted;
    r.notes = pick('notes', seed.notes);
    r.adrian = num(pick('adrian', seed.adrian));
    r.sleeper = num(pick('sleeper', seed.sleeper, sp?.classRank));
    r.ktc = num(pick('ktc', seed.ktc));
    r.diff = isNum(r.adrian) && isNum(r.sleeper) ? r.sleeper - r.adrian : null;
    r.avg = mean([r.adrian, r.sleeper, r.ktc].filter(isNum));
    for (const k of ['value', 'floor', 'ceiling', 'room', 'skill', 'news', 'year1', 'year2', 'ppr', 'injury', 'ras', 'grade', 'bonus', 'posNeed']) r[k] = num(pick(k, seed[k]));
    r.birthday = pick('birthday', seed.birthday, sp?.birth);
    r.age = ageAt(r.birthday, year);
    r.ageRate = ageRate(r.age);
    r.capital = num(pick('capital', seed.capital, draftCapital(num(r.nflPick))));
    const present = RATING_KEYS.filter(k => isNum(r[k]));
    r.avgAll = mean(present.map(k => r[k]));
    const wsum = present.reduce((a, k) => a + weights[k], 0);
    r.weighted = wsum > 0 ? present.reduce((a, k) => a + r[k] * weights[k], 0) / wsum : null;
    r.rank = isNum(r.adrian) ? r.adrian : isNum(r.avg) ? Math.round(r.avg) : null;
    rows.push(r);
  }

  const sort = classSort(year);
  const blank = v => v == null || v === '';
  const cmp = (a, b) => {
    const x = a[sort.col], y = b[sort.col];
    if (blank(x) || blank(y)) return blank(x) - blank(y);
    const d = isNum(x) && isNum(y) ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return sort.dir === 'asc' ? d : -d;
  };
  if (sort.col !== 'slot') rows.sort(cmp);
  rows.forEach((r, i) => { r.slot = i < teams * rounds ? pickLabel(Math.floor(i / teams) + 1, (i % teams) + 1) : 'UDFA'; });

  const info = { year, rows, weights, sort, teams, rounds, byName: new Map(rows.map(r => [r.key, r])), pre: nfl?.state === 'pre' || !nfl };
  cache.set(year, info);
  return info;
}

export function setCell(year, key, field, value) {
  store.set(['class', year, 'rows', key, field], value === '' || value == null ? undefined : value);
  invalidate();
}
export function addPlayer(year, name) {
  const list = store.get(['class', year, 'added'], []);
  if (name.trim() && !list.some(n => norm(n) === norm(name))) store.set(['class', year, 'added'], [...list, name.trim()]);
  invalidate();
}
export function removePlayer(year, key) {
  store.set(['class', year, 'added'], store.get(['class', year, 'added'], []).filter(n => norm(n) !== key));
  store.set(['class', year, 'rows', key], undefined);
  invalidate();
}

/* ================= Draft order ================= */

const mpf = r => (r.settings.ppts || 0) + (r.settings.ppts_decimal || 0) / 100;
const pf = r => (r.settings.fpts || 0) + (r.settings.fpts_decimal || 0) / 100;
const bracketTeams = b => [...new Set(b.flatMap(m => [m.t1, m.t2]).filter(isNum))];
const final = b => b.find(m => m.p === 1);

// Reverse order of finish, by the league's rule: toilet-bowl loser picks first, champion last,
// and inside each tier the lower max-points-for picks earlier.
export function finishOrder(lg) {
  const standing = [...lg.rosters].sort((a, b) => (b.settings.wins - a.settings.wins) || (pf(b) - pf(a)));
  const ids = standing.map(r => r.roster_id);
  const n = lg.league.settings.playoff_teams || 4;
  let playoff = bracketTeams(lg.winners), toilet = bracketTeams(lg.losers);
  if (!playoff.length) playoff = ids.slice(0, n);
  if (!toilet.length) toilet = ids.filter(id => !playoff.includes(id)).slice(-n);
  const middle = ids.filter(id => !playoff.includes(id) && !toilet.includes(id));
  const decided = isNum(final(lg.winners)?.w) && isNum(final(lg.losers)?.w);
  const champ = isNum(final(lg.winners)?.w) ? final(lg.winners).w : ids.find(id => playoff.includes(id));
  const loser = isNum(final(lg.losers)?.w) ? final(lg.losers).w : [...ids].reverse().find(id => toilet.includes(id));
  const byMpf = list => list.map(id => lg.rosters.find(r => r.roster_id === id)).sort((a, b) => mpf(a) - mpf(b)).map(r => r.roster_id);
  const tier = (list, label) => byMpf(list).map((rosterId, i, a) => ({ rosterId, rule: `${a.length === 1 ? '' : i === 0 ? '< ' : i === a.length - 1 ? '> ' : '- '}MPF of ${label}` }));
  const order = [
    { rosterId: loser, rule: 'Toilet Bowl Loser' },
    ...tier(toilet.filter(id => id !== loser), 'toilet bowl (excluding loser)'),
    ...tier(middle, 'non-toilet/non-playoff'),
    ...tier(playoff.filter(id => id !== champ), 'playoff (excluding champion)'),
    { rosterId: champ, rule: 'Champion' },
  ].filter(o => o.rosterId != null);
  // The numbers the rule is applied to, so the sheet can show its working.
  for (const o of order) {
    const r = lg.rosters.find(x => x.roster_id === o.rosterId);
    Object.assign(o, { name: ownerName(lg, o.rosterId), seed: ids.indexOf(o.rosterId) + 1, wins: r.settings.wins, losses: r.settings.losses, ties: r.settings.ties || 0, pf: pf(r), mpf: mpf(r) });
  }
  return { order, decided, season: lg.season };
}

export function draftOrder(year) {
  year = Number(year);
  const own = leagueFor(year), prev = leagueFor(year - 1);
  const lg = own || current();
  let slots = null, projected = false;
  const basis = prev ? finishOrder(prev) : null;
  const d = own?.draft;
  if (d?.slot_to_roster_id) slots = Object.entries(d.slot_to_roster_id).sort((a, b) => a[0] - b[0]).map(([, rosterId]) => ({ rosterId }));
  else if (d?.draft_order) {
    slots = Object.entries(d.draft_order).sort((a, b) => a[1] - b[1])
      .map(([userId]) => ({ rosterId: own.rosters.find(r => r.owner_id === userId)?.roster_id }));
    if (slots.some(s => s.rosterId == null)) slots = null;
  }
  if (!slots && basis) { slots = basis.order; projected = !basis.decided; }
  if (!slots) slots = lg.rosters.map(r => ({ rosterId: r.roster_id }));
  const rounds = d?.settings?.rounds || lg.league.settings.draft_rounds || 4;
  const teams = slots.length;
  const made = new Map((own?.picks || []).map(p => [p.pick_no, p]));
  const traded = new Map(state.traded.filter(t => Number(t.season) === year).map(t => [`${t.round}:${t.roster_id}`, t.owner_id]));
  const picks = [];
  for (let round = 1; round <= rounds; round++) {
    slots.forEach((s, i) => {
      const pickNo = (round - 1) * teams + i + 1, pk = made.get(pickNo);
      const ownerId = pk?.roster_id ?? traded.get(`${round}:${s.rosterId}`) ?? s.rosterId;
      picks.push({ round, slot: i + 1, pickNo, label: pickLabel(round, i + 1), original: ownerName(lg, s.rosterId), owner: ownerName(lg, ownerId), pick: pk || null });
    });
  }
  return { year, lg, slots, picks, rounds, teams, projected, basis };
}

// Seasons after `year` that already have traded picks: ownership only, the order is not known yet.
export function futureOwnership(year) {
  const lg = current();
  const seasons = [...new Set(state.traded.map(t => Number(t.season)))].filter(s => s > year).sort();
  const rounds = lg.league.settings.draft_rounds || 4;
  return seasons.map(season => {
    const traded = new Map(state.traded.filter(t => Number(t.season) === season).map(t => [`${t.round}:${t.roster_id}`, t.owner_id]));
    const rows = [];
    for (let round = 1; round <= rounds; round++) for (const o of ownerOrder(lg)) {
      rows.push({ round, original: o.name, owner: ownerName(lg, traded.get(`${round}:${o.rosterId}`) ?? o.rosterId) });
    }
    return { season, rows };
  });
}

/* ================= Mock + Real Results ================= */

export function mockList(year) {
  const seeded = state.seed.mocks[year] || [];
  return seeded.length ? seeded : [{ name: 'Mock 1', picks: [], description: '' }];
}

export function board(year, kind, idx = 0) {
  const order = draftOrder(year), cls = classInfo(year);
  const seedMock = kind === 'mock' ? mockList(year)[idx] : state.seed.results[year] || { picks: [], description: '', gradeColumns: [] };
  const seedByPick = new Map((seedMock.picks || []).map(p => [p.pick, p]));
  const path = kind === 'mock' ? ['mock', year, idx] : ['results', year];
  const gradeColumns = seedMock.gradeColumns || [];
  const taken = new Set();
  const rows = order.picks.map(p => {
    let name = '', meta = null;
    if (kind === 'mock') name = store.get([...path, 'picks', p.label], seedByPick.get(p.label)?.player) || '';
    else if (p.pick) { meta = p.pick.metadata || {}; name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim(); }
    const row = name ? cls.byName.get(norm(name)) : null;
    if (name) taken.add(norm(name));
    const grades = {};
    for (const c of gradeColumns) grades[c] = store.get([...path, 'grades', p.label, c], seedByPick.get(p.label)?.grades?.[c]) || '';
    return {
      ...p, via: p.owner === p.original ? '-' : p.original, player: row?.name || name,
      pos: row?.pos || meta?.position || '', team: row?.team || teamNick(meta?.team) || '',
      grade: name ? grade(p.pickNo, row?.rank ?? null) : '', grades,
    };
  });
  const available = cls.rows.filter(r => !taken.has(r.key));
  return { order, cls, rows, available, gradeColumns, path, description: store.get([...path, 'description'], seedMock.description || '') };
}

/* ================= Predictions ================= */

export function predictions(lg) {
  const season = lg.season, owners = ownerOrder(lg), names = new Map(owners.map(o => [o.rosterId, o.name]));
  const through = scoredThrough(lg), start = lg.league.settings.playoff_week_start || 99;
  const seedWeeks = state.seed.predictions[season] || {};
  const blankRec = () => new Map(owners.map(o => [o.rosterId, { w: 0, l: 0 }]));
  const real = blankRec(), proj = blankRec(), comp = blankRec();
  const bump = (rec, win, lose) => { rec.get(win).w++; rec.get(lose).l++; };
  let right = 0, called = 0;
  const weeks = [];
  for (let w = 1; w <= lastWeek(lg); w++) {
    const byId = new Map();
    for (const m of lg.matchups?.[w - 1] || []) if (m.matchup_id != null) { if (!byId.has(m.matchup_id)) byId.set(m.matchup_id, []); byId.get(m.matchup_id).push(m); }
    const seeded = seedWeeks[w] || [];
    const games = [];
    for (const [id, pair] of [...byId].sort((a, b) => a[0] - b[0])) {
      if (pair.length !== 2) continue;
      let [a, b] = pair.sort((x, y) => x.roster_id - y.roster_id);
      const si = seeded.findIndex(s => (s[0] === names.get(a.roster_id) && s[1] === names.get(b.roster_id)) || (s[0] === names.get(b.roster_id) && s[1] === names.get(a.roster_id)));
      if (si >= 0 && seeded[si][0] === names.get(b.roster_id)) [a, b] = [b, a];
      const key = [a.roster_id, b.roster_id].sort((x, y) => x - y).join('-');
      const seedPick = si >= 0 ? [a, b].find(t => names.get(t.roster_id) === seeded[si][2])?.roster_id : undefined;
      const pick = store.get(['pred', season, w, key], seedPick) ?? null;
      const played = w <= through && (a.points > 0 || b.points > 0) && a.points !== b.points;
      const winner = played ? (a.points > b.points ? a : b).roster_id : null;
      const other = id2 => (id2 === a.roster_id ? b.roster_id : a.roster_id);
      if (winner != null) bump(real, winner, other(winner));
      if (pick != null) bump(proj, pick, other(pick));
      const c = winner ?? pick;
      if (c != null) bump(comp, c, other(c));
      if (winner != null && pick != null) { called++; if (winner === pick) right++; }
      games.push({ key, order: si >= 0 ? si : 99 + id, t1: a.roster_id, t2: b.roster_id, p1: a.points, p2: b.points, pick, winner });
    }
    games.sort((x, y) => x.order - y.order);
    if (games.length) weeks.push({ week: w, title: `Week ${w}${w >= start ? ` - PLAYOFF ${w - start + 1}` : ''}`, games });
  }
  const pctOf = r => (r.w + r.l ? r.w / (r.w + r.l) : null);
  const table = rec => owners.map(o => ({ ...o, ...rec.get(o.rosterId), pct: pctOf(rec.get(o.rosterId)) }));
  const ranked = rec => table(rec).filter(r => r.pct != null).sort((a, b) => b.pct - a.pct);
  const fin = finishOrder(lg);
  return {
    season, owners, names, weeks,
    real: table(real), proj: table(proj), comp: table(comp),
    realRank: ranked(real), projRank: ranked(proj), compRank: ranked(comp),
    accuracy: { right, wrong: called - right, pct: called ? right / called : null },
    draft: fin.order.map((o, i) => ({ pick: i + 1, name: names.get(o.rosterId), rule: o.rule })).reverse(), draftDecided: fin.decided,
  };
}
export function cyclePick(lg, week, game) {
  const next = game.pick == null ? game.t1 : game.pick === game.t1 ? game.t2 : null;
  store.set(['pred', lg.season, week, game.key], next ?? undefined);
  // A cleared cell must stay cleared even where the seed has a pick.
  if (next == null && state.seed.predictions[lg.season]) store.set(['pred', lg.season, week, game.key], null);
}

/* ================= Power rankings ================= */

export const powerRankings = () => store.get(['power'], state.seed.powerRankings);
export const savePower = list => store.set(['power'], list);
