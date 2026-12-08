// The sheet's formulas, fed by Sleeper + data files + hand-entered cells.
import { state, current, leagueFor, ownerName, ownerOrder, lastWeek, scoredThrough, teamNick, upcomingClass, loadStats, loadValues } from './data.js';
import * as store from './store.js';
import { norm, editDistance, isNum, num, mean, pickLabel, grade, TEAM_NAME } from './util.js';
import { MODEL_KEYS, MODEL_CATS, MODEL_WEIGHTS, CAT_WEIGHTS, scoreProspect, blend } from './prospect.js';

/* ================= Data Source ================= */

export const RATING_KEYS = ['value', 'floor', 'ceiling', 'room', 'skill', 'ageRate', 'news', 'year1', 'year2', 'ppr', 'capital', 'injury', 'ras', 'grade', 'bonus', 'posNeed'];
const ASC = new Set(['slot', 'name', 'pos', 'team', 'nflPick', 'drafted', 'adrian', 'sleeper', 'ktc', 'avg', 'age', 'birthday', 'notes']);
const SEED_SORT = { AVG: 'avg', 'Weighted Exlude Empties': 'weighted' };

const latestSeedClass = () => {
  const ys = Object.keys(state.seed.classes).sort();
  return state.seed.classes[ys[ys.length - 1]];
};

// Classes with a hand-entered rating sheet (the two legacy years) keep it; newer classes are scored by the prospect model.
export const isModelClass = year => !state.seed.classes[year];
export function classWeights(year) {
  if (isModelClass(year)) return Object.fromEntries(MODEL_KEYS.map(k => [k, store.get(['class', year, 'weights', k], MODEL_WEIGHTS[k])]));
  const base = (state.seed.classes[year] || latestSeedClass()).weights;
  const out = {};
  for (const k of RATING_KEYS) out[k] = store.get(['class', year, 'weights', k], base[k] ?? 0);
  return out;
}
export const catWeights = year => Object.fromEntries(MODEL_CATS.map(c => [c.key, store.get(['class', year, 'catWeights', c.key], CAT_WEIGHTS[c.key])]));
export function classSort(year) {
  const saved = store.get(['class', year, 'sort']);
  if (saved) return saved;
  const s = state.seed.classes[year]?.sort;
  if (isModelClass(year)) return { col: 'weighted', dir: 'desc' };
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

const UNRANKED_PICK = 130;
const cache = new Map();
// Names offered when adding a player to a class: producing college players who are not on the sheet yet.
export function suggestions(year) {
  const have = new Set(classInfo(year).rows.map(r => r.key));
  return (state.candidates?.[year]?.players || []).filter(p => !have.has(norm(p.name))).map(p => ({ label: p.name, pos: p.pos, college: p.college }));
}
export const invalidate = () => cache.clear();

/* ---- Draft Details source: which projected draft (or the real one) fills Team and NFL Draft Pick ---- */
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
const REAL = { id: 'real', name: 'NFL Draft', note: 'The real NFL draft: filled in as picks are made (empty until it happens)' };
export const draftSources = year => (isModelClass(year) ? [...(state.mocks?.[year]?.sources || []), REAL] : []);
export function draftSource(year) {
  const list = draftSources(year);
  if (!list.length) return null;
  const saved = lsGet(`dynasty.dsrc.${year}`);
  const hit = list.find(s => s.id === saved);
  if (hit) return hit;
  return state.nflDraft[year]?.state === 'post' ? REAL : list[0];
}
export function cycleDraftSource(year) {
  const list = draftSources(year), cur = draftSource(year);
  if (list.length < 2) return;
  lsSet(`dynasty.dsrc.${year}`, list[(list.findIndex(s => s.id === cur.id) + 1) % list.length].id);
  invalidate();
}

/* ---- My fantasy team: switches on the optional positional-need score ---- */
export const myTeam = () => { const v = lsGet('dynasty.team'); return v ? Number(v) : null; };
export function setMyTeam(id) { lsSet('dynasty.team', id ? String(id) : null); invalidate(); }

export function classInfo(year) {
  year = Number(year);
  if (cache.has(year)) return cache.get(year);
  const seedClass = state.seed.classes[year];
  const nfl = state.nflDraft[year];
  const sleeperClass = state.classPlayers.get(year) || new Map();
  const lg = leagueFor(year);
  const byId = new Map(state.players.map(p => [p.id, p]));
  const edits = store.get(['class', year, 'rows'], {});
  const weights = classWeights(year), cw = catWeights(year), isModel = isModelClass(year);
  const proPool = state.prospects?.[year]?.players || [];
  const proById = new Map(proPool.map(p => [p.espnId, p])), proByName = new Map(proPool.map(p => [norm(p.name), p]));
  const abbrOf = Object.fromEntries(Object.entries(TEAM_NAME).map(([a, n]) => [n, a]));

  // Who is on the sheet: the saved rows, every skill player in the NFL draft file, anyone taken in the league draft, anyone typed in.
  const src = new Map();
  const touch = (name, part) => {
    const key = norm(name);
    if (!key) return;
    if (!src.has(key)) src.set(key, { key, name });
    Object.assign(src.get(key), part);
  };
  // The sheet's spelling can differ from the feed's ("Boerkicher" / "Boerkircher", "Jaylen" / "Jaylin"): a sheet player with no exact
  // name match joins the one unmatched feed player at the same position whose name is within two edits.
  const feedKeys = new Set((nfl?.players || []).map(p => norm(p.name)));
  const claimed = new Set((seedClass?.players || []).map(p => norm(p.name)).filter(k => feedKeys.has(k)));
  const alias = new Map();
  for (const p of seedClass?.players || []) {
    const k = norm(p.name);
    if (feedKeys.has(k)) continue;
    const near = (nfl?.players || []).filter(f => !claimed.has(norm(f.name)) && (!p.pos || f.pos === p.pos) && editDistance(k, norm(f.name)) <= 2)
      .sort((a, b) => editDistance(k, norm(a.name)) - editDistance(k, norm(b.name)))[0];
    if (near) { claimed.add(norm(near.name)); alias.set(k, near.name); }
  }
  for (const p of seedClass?.players || []) touch(alias.get(norm(p.name)) || p.name, { seed: p });
  for (const p of nfl?.players || []) if (p.pos !== 'FB' || src.has(norm(p.name))) touch(p.name, { nfl: p });
  for (const pk of lg?.picks || []) {
    const name = `${pk.metadata?.first_name || ''} ${pk.metadata?.last_name || ''}`.trim();
    touch(name, { pick: pk });
  }
  for (const p of state.manual?.[year]?.players || []) touch(p.name, { manual: p });
  for (const name of store.get(['class', year, 'added'], [])) touch(name, { added: true });

  const teams = lg?.league.total_rosters || current().league.total_rosters || 10;
  const rounds = lg?.draft?.settings?.rounds || (seedClass && year < current().season ? 3 : current().league.settings.draft_rounds) || 4;

  // Draft Details source: a projected draft (mock) fills team and pick for every player it covers; the real draft only what has happened.
  const dsrc = isModel ? draftSource(year) : null;
  const draftLive = nfl?.state === 'post';
  const pffRank = new Map((state.mocks?.[year]?.sources?.find(x => x.id === 'pff-board')?.picks || []).map(p => [norm(p.name), p.overall]));   // a player a mock leaves out is no better than PFF's own rank
  const mockPicks = dsrc && dsrc.id !== 'real' && !draftLive ? new Map((dsrc.picks || []).map(p => [norm(p.name), p])) : null;
  const needCtx = isModel && myTeam() ? gradeCtx.get(year)?.needs?.teams.get(myTeam()) : null;

  // KTC rank inside this class: KeepTradeCut's devy rankings for now (players below its top 200 stay empty). Once KTC moves
  // these players into its rookie rankings this is the one place to read those from instead.
  const ktcRank = new Map();
  if (isModel) for (const d of state.values?.devy || []) { const k = norm(d.name); if (src.has(k) && !ktcRank.has(k)) ktcRank.set(k, ktcRank.size + 1); }

  const rows = [];
  for (const s of src.values()) {
    const seed = s.seed || {}, nd = s.nfl;
    // Once the NFL draft is in the feed, a player's pos / team / pick are the feed's and can't be hand-edited.
    const mp = mockPicks && !draftLive ? mockPicks.get(s.key) || null : null;
    const locked = nd?.overall != null || !!mockPicks;
    const ed = { ...(edits[s.key] || {}) };
    if (locked) for (const k of ['pos', 'team', 'nflPick']) delete ed[k];
    const sp = (s.pick && byId.get(s.pick.player_id)) || sleeperClass.get(s.key);
    const pick = (k, ...rest) => { for (const v of [ed[k], ...rest]) if (v !== undefined && v !== null && v !== '') return v; return null; };
    const r = { key: s.key, id: sp?.id || s.pick?.player_id || null, name: nd?.name || seed.name || sp?.name || s.name, added: !!s.added && !s.seed && !s.nfl && !s.pick && !s.manual };
    r.locked = locked;
    r.edited = new Set(Object.keys(ed).filter(k => ed[k] != null && ed[k] !== ''));
    r.espnId = nd?.espnId || sp?.espnId || s.manual?.espnId || null;
    r.college = nd?.college || sp?.college || seed.college || s.manual?.college || null;
    r.pos = pick('pos', nd?.pos, seed.pos, s.manual?.pos, sp?.pos, s.pick?.metadata?.position);
    r.team = mockPicks ? mp?.team ?? null : pick('team', nd?.team, seed.team, teamNick(sp?.team), teamNick(s.pick?.metadata?.team));
    r.nflPick = mockPicks ? mp?.overall ?? null : pick('nflPick', nd?.overall, seed.nflPick);
    r.pickProjected = !!mp;
    r.on = pick('on', seed.on) ?? true;
    r.drafted = s.pick ? pickLabel(s.pick.round, s.pick.draft_slot) : null;
    r.available = !r.drafted;
    r.notes = pick('notes', seed.notes);
    r.adrian = num(pick('adrian', seed.adrian));
    r.sleeper = num(pick('sleeper', seed.sleeper, sp?.classRank));
    r.ktc = num(pick('ktc', seed.ktc, ktcRank.get(s.key)));
    r.diff = isNum(r.adrian) && isNum(r.sleeper) ? r.sleeper - r.adrian : null;
    r.avg = mean([r.adrian, r.sleeper, r.ktc].filter(isNum));
    if (isModel) {
      const pros = (nd?.espnId && proById.get(nd.espnId)) || (sp?.espnId && proById.get(String(sp.espnId))) || proByName.get(s.key) || null;
      if (!r.espnId) r.espnId = pros?.espnId || null;
      if (!r.college) r.college = pros?.college || (pros?.collegeTeam ? `#${pros.collegeTeam}` : null);
      const abbr = mp?.abbr || nd?.teamAbbr || abbrOf[r.team] || null;
      const assumed = mockPicks && !mp && num(r.nflPick) == null;   // not in the projected draft at all: assume a late pick instead of leaving capital blank
      const sc = scoreProspect({ pros, pos: r.pos, pick: assumed ? (pffRank.get(s.key) ?? UNRANKED_PICK) : num(r.nflPick), abbr, draftYear: year, espnGrade: nd?.espnGrade, ref: state.reference, teams: state.nflTeams });
      if (assumed) sc.why.capital = pffRank.has(s.key) ? `Not in this projected draft: uses his PFF big-board rank (#${pffRank.get(s.key)}) as the pick.` : `Not in this projected draft: assumes a late pick (~${UNRANKED_PICK}).`;
      sc.myNeed = needCtx && needCtx[r.pos] ? needCtx[r.pos].need : null;
      if (sc.myNeed != null) sc.why.myNeed = `Your roster's ${r.pos} need: ${needCtx[r.pos].need.toFixed(1)} (5 = neutral; weaker than your other positions scores higher)`;
      for (const k of MODEL_KEYS) r[k] = num(pick(k, sc[k]));
      r.why = sc.why;
      r.birthday = pick('birthday', pros?.dob, sp?.birth);
      r.age = ageAt(r.birthday, year) ?? sc.age ?? null;
      r.ageEst = !r.birthday && sc.ageEst;
      const b = blend(r, weights, cw);
      r.weighted = b.overall;
      for (const c of MODEL_CATS) r[`c_${c.key}`] = b.cats[c.key];
      r.avgAll = mean(MODEL_KEYS.filter(k => k !== 'bonus' && isNum(r[k])).map(k => r[k]));
    } else {
      for (const k of ['value', 'floor', 'ceiling', 'room', 'skill', 'news', 'year1', 'year2', 'ppr', 'injury', 'ras', 'grade', 'bonus', 'posNeed']) r[k] = num(pick(k, seed[k]));
      r.birthday = pick('birthday', seed.birthday, sp?.birth);
      r.age = ageAt(r.birthday, year);
      r.ageRate = ageRate(r.age);
      r.capital = num(pick('capital', seed.capital, draftCapital(num(r.nflPick))));
      const present = RATING_KEYS.filter(k => isNum(r[k]));
      r.avgAll = mean(present.map(k => r[k]));
      const wsum = present.reduce((a, k) => a + weights[k], 0);
      r.weighted = wsum > 0 ? present.reduce((a, k) => a + r[k] * weights[k], 0) / wsum : null;
    }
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
  // No rankings entered yet (a class still months from its draft): grade against the board order instead.
  if (rows.every(r => r.rank == null)) rows.forEach((r, i) => { r.rank = i + 1; });

  const info = { year, source: dsrc, rows, weights, catWeights: cw, isModel, sort, teams, rounds, byName: new Map(rows.map(r => [r.key, r])), pre: nfl?.state === 'pre' || !nfl };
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
      picks.push({ round, slot: i + 1, pickNo, ownerId, label: pickLabel(round, i + 1), original: ownerName(lg, s.rosterId), owner: ownerName(lg, ownerId), pick: pk || null });
    });
  }
  return { year, lg, slots, picks, rounds, teams, projected, basis };
}

// Forfeited picks (rule 4: a punishment not carried out costs the loser picks). Keyed by the pick's label, e.g. "1.05".
const forfeitKey = pk => `${pk.round}:${pk.original}`;
export function isForfeited(year, pk) {
  const own = store.get(['forfeit', Number(year), forfeitKey(pk)]);   // a tick or untick in this browser wins
  if (own !== undefined) return !!own;
  return (state.forfeits?.[year] || []).some(f => f.round === pk.round && f.original === pk.original);
}
export const toggleForfeit = (year, pk) => store.set(['forfeit', Number(year), forfeitKey(pk)], !isForfeited(year, pk));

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

/* ================= Grading inputs ================= */

const POSITIONS = ['QB', 'RB', 'WR', 'TE'];
const NEED_WEIGHT = 0.6; // picks of grade credit per point of need above/below 5
const gradeCtx = new Map();

// How many players at each position a lineup actually uses (flex spots shared by RB and WR).
function starterCounts(lg) {
  const slots = lg.league.roster_positions || [];
  const count = p => slots.filter(x => x === p).length;
  const flex = Math.ceil(slots.filter(x => /FLEX/.test(x)).length / 3);
  return { QB: count('QB') || 1, RB: (count('RB') || 2) + flex, WR: (count('WR') || 2) + flex, TE: count('TE') || 1 };
}

// Positional need of every roster going into the `year` rookie draft: 5 is neutral, higher means that position is weaker
// than the rest of that roster (each position is first ranked against the league, then compared within the team).
// Rosters and production are the ones from the season before the draft, so it reads as of draft time;
// for the draft still to come, current dynasty value counts as well.
function computeNeeds(year, stats, values) {
  const lg = leagueFor(year - 1) || current();
  const pos = new Map(state.players.map(p => [p.id, p.pos]));
  const games = Math.max(1, ...[...stats.values()].map(v => v.gp));
  const n = starterCounts(lg);
  // Points per game, discounted for missed time: half the credit depends on being available.
  const output = id => { const v = stats.get(id); return v ? (v.pts / v.gp) * (0.5 + 0.5 * Math.min(1, v.gp / games)) : 0; };
  const topSum = (list, k) => list.sort((a, b) => b - a).slice(0, k).reduce((a, b) => a + b, 0);
  const teams = lg.rosters.map(r => {
    const out = { rosterId: r.roster_id, name: ownerName(lg, r.roster_id) };
    for (const p of POSITIONS) {
      const ids = (r.players || []).filter(id => pos.get(id) === p);
      out[p] = { ppg: topSum(ids.map(output), n[p]), value: values ? topSum(ids.map(id => values.get(id) || 0), n[p]) : null };
    }
    return out;
  });
  const last = Math.max(1, teams.length - 1);
  for (const p of POSITIONS) {
    const rank = key => new Map([...teams].sort((a, b) => b[p][key] - a[p][key]).map((t, i) => [t.rosterId, i]));
    const byPpg = rank('ppg'), byValue = values ? rank('value') : null;
    for (const t of teams) {
      const parts = [byPpg.get(t.rosterId), ...(byValue ? [byValue.get(t.rosterId)] : [])];
      t[p].abs = (10 * mean(parts)) / last;
      t[p].ppgRank = byPpg.get(t.rosterId) + 1;
      t[p].valueRank = byValue ? byValue.get(t.rosterId) + 1 : null;
    }
  }
  // Need is relative to the roster itself: a position is a need only if it is weaker than the team's other positions.
  // A team that is strong everywhere sits at 5 across the board and is not penalised for it.
  const wsum = POSITIONS.reduce((a, p) => a + n[p], 0);
  for (const t of teams) {
    const avg = POSITIONS.reduce((a, p) => a + t[p].abs * n[p], 0) / wsum;
    for (const p of POSITIONS) t[p].need = Math.max(0, Math.min(10, 5 + (t[p].abs - avg)));
  }
  return { season: lg.season, starters: n, usesValue: !!values, teams: new Map(teams.map(t => [t.rosterId, t])) };
}

// Where each player of a past class would go if the draft were re-run today:
// 60% current dynasty value, 40% fantasy points per game played since being drafted.
function computeRedraft(cls, statsBySeason, values) {
  const rows = cls.rows.map(r => ({
    key: r.key,
    value: (r.id && values.get(r.id)) || 0,
    ppg: r.id ? (gp => (gp ? statsBySeason.reduce((a, s) => a + (s.get(r.id)?.pts || 0), 0) / gp : 0))(statsBySeason.reduce((a, s) => a + (s.get(r.id)?.gp || 0), 0)) : 0,
  }));
  const rank = k => new Map([...rows].sort((a, b) => b[k] - a[k]).map((r, i) => [r.key, i + 1]));
  const rv = rank('value'), rp = rank('ppg');
  const hasValues = rows.some(r => r.value > 0);
  const score = r => (hasValues ? 0.6 * rv.get(r.key) + 0.4 * rp.get(r.key) : rp.get(r.key));
  const out = new Map();
  [...rows].sort((a, b) => score(a) - score(b) || b.value - a.value).forEach((r, i) => out.set(r.key, { rank: i + 1, value: r.value, ppg: r.ppg, valueRank: rv.get(r.key), ppgRank: rp.get(r.key) }));
  return out;
}

// Loads whatever the grades for this class need. Safe to call on every render (cached underneath).
export async function prepareGrades(year, kind) {
  year = Number(year);
  const nflSeason = Number(state.nfl.season), upcoming = year >= upcomingClass();
  const before = Math.min(year - 1, nflSeason);
  const [stats, values] = await Promise.all([loadStats(before), loadValues()]);
  const ctx = { needs: computeNeeds(year, stats, upcoming && values.size ? values : null), redraft: null };
  const lg = leagueFor(year);
  if (kind === 'results' && lg?.draft?.status === 'complete' && year <= nflSeason) {
    const seasons = [];
    for (let s = year; s <= nflSeason; s++) seasons.push(s);
    ctx.redraft = computeRedraft(classInfo(year), await Promise.all(seasons.map(loadStats)), values);
  }
  const first = !gradeCtx.has(year);
  gradeCtx.set(year, ctx);
  if (first && myTeam()) invalidate();
  return ctx;
}

/* ================= Mock + Real Results ================= */

const mockAll = year => {
  const seeded = state.seed.mocks[year] || [];
  const base = seeded.length ? seeded : [{ name: 'Mock 1', picks: [], description: '' }];
  const extra = Number(store.get(['mockExtra', year], 0)) || 0;
  return [...base, ...Array.from({ length: extra }, (_, i) => ({ name: `Mock ${base.length + i + 1}`, picks: [], description: '' }))]
    .map((m, idx) => ({ ...m, idx, name: store.get(['mockNames', year, idx]) || m.name, deleted: !!store.get(['mockDeleted', year, idx]) }));
};
// Live mock drafts (deleted ones hidden); each keeps its original idx so saved picks stay attached.
export const mockList = year => mockAll(year).filter(m => !m.deleted);
// The + button: another empty mock draft (Mock 2, 3, 4...). Returns its idx.
export function addMock(year) {
  store.set(['mockExtra', year], (Number(store.get(['mockExtra', year], 0)) || 0) + 1);
  return mockAll(year).length - 1;
}
export const renameMock = (year, idx, name) => { if (name.trim()) store.set(['mockNames', year, idx], name.trim()); };
export function deleteMock(year, idx) {
  if (mockList(year).length < 2) return false;
  store.set(['mockDeleted', year, idx], true);
  store.set(['mock', year, idx], undefined);
  return true;
}

export function board(year, kind, idx = 0) {
  const order = draftOrder(year), cls = classInfo(year), ctx = gradeCtx.get(Number(year)) || {};
  const seedMock = kind === 'mock' ? mockAll(year)[idx] : { picks: [], description: '' };
  const seedByPick = new Map((seedMock.picks || []).map(p => [p.pick, p]));
  const path = kind === 'mock' ? ['mock', year, idx] : ['results', year];
  const taken = new Set();
  // A forfeited slot is skipped on a mock (the real draft page keeps it: the league fills it with a throwaway pick).
  // Labels stay (1.05 is still 1.05), but the overall pick number closes up for grading.
  const live = kind === 'mock' ? order.picks.filter(p => !isForfeited(year, p)).map((p, i) => ({ ...p, pickNo: i + 1 })) : order.picks;
  const rows = live.map(p => {
    let name = '', meta = null;
    if (kind === 'mock') name = store.get([...path, 'picks', p.label], seedByPick.get(p.label)?.player) || '';
    else if (p.pick) { meta = p.pick.metadata || {}; name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim(); }
    const row = name ? cls.byName.get(norm(name)) : null;
    if (name) taken.add(norm(name));
    const pos = row?.pos || meta?.position || '';
    const room = name ? ctx.needs?.teams.get(p.ownerId)?.[pos] || null : null;
    const now = row && ctx.redraft ? ctx.redraft.get(row.key) : null;
    return {
      ...p, via: p.owner === p.original ? '-' : p.original, player: row?.name || name, espnId: row?.espnId || null, college: row?.college || null,
      pos, team: row?.team || teamNick(meta?.team) || '',
      need: room ? room.need : null, room,
      // One grade. Once the draft has happened it is hindsight: where he'd go in a re-draft today vs. where he went.
      // Before that it is the pick vs. the board rank. Either way, positional need at draft time nudges it.
      grade: name ? grade(p.pickNo, now ? now.rank : row?.rank ?? null, room ? (room.need - 5) * NEED_WEIGHT : 0) : '',
      now,
    };
  });
  const available = cls.rows.filter(r => !taken.has(r.key));
  return { order, cls, rows, available, path, needs: ctx.needs || null, hindsight: !!ctx.redraft, description: store.get([...path, 'description'], seedMock.description || '') };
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
  // Regular-season points scored so far (playoff and consolation weeks excluded, like Sleeper's PF and Max PF): breaks ties between equal records.
  const pf = new Map(owners.map(o => [o.rosterId, 0]));
  for (let w = 1; w <= Math.min(through, start - 1, lastWeek(lg)); w++) for (const m of lg.matchups?.[w - 1] || []) if (pf.has(m.roster_id)) pf.set(m.roster_id, pf.get(m.roster_id) + (m.points || 0));
  const pctOf = r => (r.w + r.l ? r.w / (r.w + r.l) : null);
  const byStanding = rec => (x, y) => (pctOf(rec.get(y.rosterId)) ?? -1) - (pctOf(rec.get(x.rosterId)) ?? -1) || pf.get(y.rosterId) - pf.get(x.rosterId);
  let seeds = null, prev = [];   // playoff seeds from the composite standings, and last round's games
  const round0Pairs = sd => [[sd[0], sd[3]], [sd[1], sd[2]], [sd[6], sd[9]], [sd[7], sd[8]]];
  const outcome = g => (g.winner ?? g.pick);
  for (let w = 1; w <= lastWeek(lg); w++) {
    const byId = new Map();
    for (const m of lg.matchups?.[w - 1] || []) if (m.matchup_id != null) { if (!byId.has(m.matchup_id)) byId.set(m.matchup_id, []); byId.get(m.matchup_id).push(m); }
    const seeded = seedWeeks[w] || [];
    const games = [];
    // Toilet-bowl (consolation) games don't count toward records, like Sleeper: the losers-bracket pairings of this round.
    const resolve = t => (isNum(t) ? t : t && typeof t === 'object' ? (() => { const m = (lg.losers || []).find(x => x.m === (t.w ?? t.l)); return m ? (t.w != null ? m.w : m.l) : null; })() : null);
    const consKeys = new Set((lg.losers || []).filter(m => m.r === w - start + 1).map(m => [resolve(m.t1), resolve(m.t2)]).filter(([x, y]) => isNum(x) && isNum(y)).map(p => p.sort((x, y) => x - y).join('-')));
    const settle = (a, b, ptsA, ptsB, order, key, seedPick, forceCons) => {
      const cons = w >= start && (forceCons || consKeys.has(key));
      const pick = store.get(['pred', season, w, key], seedPick) ?? null;
      const played = w <= through && (ptsA > 0 || ptsB > 0) && ptsA !== ptsB;
      const winner = played ? (ptsA > ptsB ? a : b) : null;
      const other = id2 => (id2 === a ? b : a);
      if (winner != null && !cons) bump(real, winner, other(winner));
      if (pick != null && !cons) bump(proj, pick, other(pick));
      const c = winner ?? pick;
      if (c != null && !cons) bump(comp, c, other(c));
      if (winner != null && pick != null) { called++; if (winner === pick) right++; }
      return { key, order, t1: a, t2: b, p1: ptsA, p2: ptsB, pick, winner, cons };
    };
    const playoffRound = w - start;
    if (playoffRound === 0) seeds = [...owners].sort(byStanding(comp)).map(o => o.rosterId);
    if (playoffRound >= 0 && w > through) {
      // Not played yet: matchups come from the composite standings, not Sleeper's.
      const win = i => (prev[i] && prev[i].t1 != null ? outcome(prev[i]) ?? null : null);
      const lose = i => { const g = prev[i]; const wn = g && outcome(g); return wn == null ? null : wn === g.t1 ? g.t2 : g.t1; };
      const pairs = playoffRound === 0
        ? round0Pairs(seeds)
        : playoffRound === 1 ? [[win(0), win(1)], [lose(0), lose(1)], [win(2), win(3)], [lose(2), lose(3)]] : [];
      pairs.forEach(([a, b], i) => {
        if (a == null || b == null) games.push({ key: `${w}-open-${i}`, order: i, t1: null, t2: null, pick: null, winner: null });
        else games.push(settle(a, b, 0, 0, i, [a, b].sort((x, y) => x - y).join('-'), undefined, playoffRound === 0 ? i >= 2 : playoffRound === 1 ? i >= 2 : true));
      });
    } else {
      for (const [id, pair] of [...byId].sort((a, b) => a[0] - b[0])) {
        if (pair.length !== 2) continue;
        let [a, b] = pair.sort((x, y) => x.roster_id - y.roster_id);
        const si = seeded.findIndex(s => (s[0] === names.get(a.roster_id) && s[1] === names.get(b.roster_id)) || (s[0] === names.get(b.roster_id) && s[1] === names.get(a.roster_id)));
        if (si >= 0 && seeded[si][0] === names.get(b.roster_id)) [a, b] = [b, a];
        const key = [a.roster_id, b.roster_id].sort((x, y) => x - y).join('-');
        const seedPick = si >= 0 ? [a, b].find(t => names.get(t.roster_id) === seeded[si][2])?.roster_id : undefined;
        games.push(settle(a.roster_id, b.roster_id, a.points, b.points, si >= 0 ? si : 99 + id, key, seedPick));
      }
      games.sort((x, y) => x.order - y.order);
    }
    prev = games;
    if (playoffRound === 0 && w <= through) prev = round0Pairs(seeds).map(([a, b]) => games.find(g => (g.t1 === a && g.t2 === b) || (g.t1 === b && g.t2 === a)) || { t1: null });
    if (games.length) weeks.push({ week: w, title: `Week ${w}${w >= start ? ` - PLAYOFF ${w - start + 1}` : ''}`, games });
  }
  const table = rec => owners.map(o => ({ ...o, ...rec.get(o.rosterId), pct: pctOf(rec.get(o.rosterId)) }));
  const ranked = rec => table(rec).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || pf.get(b.rosterId) - pf.get(a.rosterId));
  const fin = finishOrder(lg);
  return {
    season, owners, names, weeks,
    real: table(real), proj: table(proj), comp: table(comp),
    realRank: ranked(real), projRank: ranked(proj), compRank: ranked(comp),
    accuracy: { right, wrong: called - right, pct: called ? right / called : null },
    draft: fin.order.map((o, i) => ({ pick: i + 1, name: names.get(o.rosterId), rule: o.rule })).reverse(), draftDecided: fin.decided,
  };
}
export function setPick(lg, week, key, team) {
  store.set(['pred', lg.season, week, key], team ?? undefined);
  // A cleared cell must stay cleared even where the seed has a pick.
  if (team == null && state.seed.predictions[lg.season]) store.set(['pred', lg.season, week, key], null);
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
