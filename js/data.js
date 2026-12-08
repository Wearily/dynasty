// Everything that comes from outside: Sleeper (live, from the browser) and the static JSON in /data.
import { norm, TEAM_NAME } from './util.js';

const API = 'https://api.sleeper.app/v1';
export const LEAGUE_ID = new URLSearchParams(location.search).get('league') || '1354557129712754688';
const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
const MAX_SEASONS = 3;

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
export const sleeper = path => getJson(`${API}${path}`);
const local = path => getJson(path).catch(() => null);

/* ---- tiny IndexedDB key/value cache (the Sleeper player file is ~15 MB, asked for at most once a day) ---- */
const idb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open('dynasty', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const idbGet = key => idb().then(db => new Promise(res => {
  const r = db.transaction('kv').objectStore('kv').get(key);
  r.onsuccess = () => res(r.result); r.onerror = () => res(undefined);
})).catch(() => undefined);
const idbSet = (key, val) => idb().then(db => new Promise(res => {
  const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(val, key);
  tx.oncomplete = res; tx.onerror = res;
})).catch(() => {});

async function loadPlayers(force) {
  const cached = await idbGet('players3');
  const withExtra = c => Object.assign(c.list, { extra: c.extra || [] });
  if (cached && !force && Date.now() - cached.at < 24 * 3600e3) return withExtra(cached);
  try {
    const all = await sleeper('/players/nfl');
    const list = [], extra = [];   // extra: kickers, defenses and others, only so old trades can name them
    for (const p of Object.values(all)) {
      if (!SKILL.has(p.position)) { const nm = p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' '); if (nm && p.player_id) extra.push({ id: p.player_id, name: nm, pos: p.position || '', team: p.team || null }); continue; }
      if (!p.full_name) continue;
      list.push({ id: p.player_id, name: p.full_name, pos: p.position, team: p.team || null, birth: p.birth_date || null,
        rank: p.search_rank ?? null, rookieYear: Number(p.metadata?.rookie_year) || null, college: p.college || null, espnId: p.espn_id || null });
    }
    await idbSet('players3', { at: Date.now(), list, extra });
    return withExtra({ list, extra });
  } catch (e) {
    if (cached) return withExtra(cached);
    throw e;
  }
}

async function loadLeague(id) {
  const [league, users, rosters, drafts, winners, losers] = await Promise.all([
    sleeper(`/league/${id}`), sleeper(`/league/${id}/users`), sleeper(`/league/${id}/rosters`), sleeper(`/league/${id}/drafts`),
    sleeper(`/league/${id}/winners_bracket`).catch(() => []), sleeper(`/league/${id}/losers_bracket`).catch(() => []),
  ]);
  // The rookie draft: rookies-only player pool; a league's very first (startup) draft is not one.
  const draft = (drafts || []).find(d => d.settings?.player_type === 1) || null;
  const picks = draft && draft.status !== 'pre_draft' ? await sleeper(`/draft/${draft.draft_id}/picks`).catch(() => []) : [];
  return { id, season: Number(league.season), league, users: users || [], rosters: rosters || [], draft, picks, winners: winners || [], losers: losers || [], matchups: null };
}

export const state = { forfeits: {}, seed: null, nfl: null, leagues: [], traded: [], players: [], classPlayers: new Map(), nflDraft: {}, prospects: {}, reference: null, nflTeams: null, colleges: null, values: null, mocks: {}, candidates: {}, manual: {}, loadedAt: null };

export async function loadAll({ force = false } = {}) {
  const [seed, nfl] = await Promise.all([state.seed || getJson('data/seed.json'), sleeper('/state/nfl')]);
  const leagues = [];
  for (let id = LEAGUE_ID; id && id !== '0' && leagues.length < MAX_SEASONS;) {
    const lg = await loadLeague(id);
    leagues.push(lg);
    id = lg.league.previous_league_id;
  }
  const [traded, players] = await Promise.all([
    sleeper(`/league/${LEAGUE_ID}/traded_picks`).catch(() => []),
    loadPlayers(force).catch(() => []),
  ]);
  const classPlayers = new Map();
  for (const p of players) {
    if (!p.rookieYear) continue;
    if (!classPlayers.has(p.rookieYear)) classPlayers.set(p.rookieYear, new Map());
    classPlayers.get(p.rookieYear).set(norm(p.name), p);
  }
  // Sleeper rank inside each class: order of search_rank.
  for (const m of classPlayers.values()) {
    [...m.values()].filter(p => p.rank != null && p.rank < 9e6).sort((a, b) => a.rank - b.rank).forEach((p, i) => { p.classRank = i + 1; });
  }
  Object.assign(state, { seed, nfl, leagues, traded: traded || [], players, classPlayers, loadedAt: new Date() });
  const years = classYears();
  const files = await Promise.all(years.map(y => local(`data/nfl-draft-${y}.json`)));
  years.forEach((y, i) => { state.nflDraft[y] = files[i]; });
  const [manualFiles, candFiles, mockFiles, reference, nflTeams, colleges, pros, values] = await Promise.all([Promise.all(years.map(y => local(`data/manual-${y}.json`))), Promise.all(years.map(y => local(`data/candidates-${y}.json`))), Promise.all(years.map(y => local(`data/mocks-${y}.json`))), local('data/reference.json'), local('data/nfl-teams.json'), local('data/colleges.json'), Promise.all(years.map(y => local(`data/prospects-${y}.json`))), local('data/values.json')]);
  Object.assign(state, { reference, nflTeams, colleges, values });
  state.forfeits = (await local('data/forfeits.json')) || {};
  years.forEach((y, i) => { state.prospects[y] = pros[i]; state.mocks[y] = mockFiles[i]; state.candidates[y] = candFiles[i]; state.manual[y] = manualFiles[i]; });
  return state;
}

/* ---- seasons and classes ---- */
export const current = () => state.leagues[0];
export const leagueFor = season => state.leagues.find(l => l.season === Number(season)) || null;
// The class being scouted next: this season's until its rookie draft is finished, then next year's.
export function upcomingClass() {
  const lg = current();
  return lg.draft && lg.draft.status === 'complete' ? lg.season + 1 : lg.season;
}
export function classYears() {
  const set = new Set();
  for (const l of state.leagues) set.add(l.season + 1);
  for (const y of Object.keys(state.seed.classes)) set.add(Number(y));
  return [...set].sort((a, b) => b - a);
}

/* ---- owners ---- */
const FALLBACK = ['#d9d2e9', '#d0e0e3', '#ead1dc', '#d9ead3', '#fce5cd', '#fff2cc', '#e6b8af', '#cfe2f3', '#f4cccc', '#c9daf8', '#d9d9d9', '#b6d7a8'];
export function ownerName(lg, rosterId) {
  const roster = lg.rosters.find(r => r.roster_id === rosterId);
  if (!roster) return '';
  const user = lg.users.find(u => u.user_id === roster.owner_id);
  return state.seed.owners[roster.owner_id] || user?.display_name || `Team ${rosterId}`;
}
export function ownerStyle(name) {
  if (!name) return '';
  let c = state.seed.ownerColors[name];
  if (!c) { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; c = FALLBACK[h % FALLBACK.length]; }
  return `background:${c}`;
}
// Owners in the sheet's column order, then anyone new.
export function ownerOrder(lg) {
  const pos = n => { const i = state.seed.ownerOrder.indexOf(n); return i < 0 ? 999 : i; };
  return lg.rosters.map(r => ({ rosterId: r.roster_id, name: ownerName(lg, r.roster_id) }))
    .sort((a, b) => pos(a.name) - pos(b.name) || a.rosterId - b.rosterId);
}

/* ---- matchups (loaded when a Predictions tab is opened) ---- */
export function lastWeek(lg) {
  const s = lg.league.settings;
  const rounds = Math.max(1, Math.ceil(Math.log2(s.playoff_teams || 2)));
  return Math.min(18, (s.playoff_week_start || 15) + rounds - 1);
}
export function scoredThrough(lg) {
  if (lg.league.status === 'complete') return 99;
  if (lg.league.status !== 'in_season' && lg.league.status !== 'post_season') return 0;
  return lg.league.settings.last_scored_leg ?? Math.max(0, (state.nfl.leg || 1) - 1);
}
export async function loadMatchups(lg, force) {
  if (lg.matchups && !force) return lg.matchups;
  const key = `matchups:${lg.id}`;
  if (lg.league.status === 'complete') {
    const cached = await idbGet(key);
    if (cached) return (lg.matchups = cached);
  }
  const n = lastWeek(lg);
  const weeks = await Promise.all(Array.from({ length: n }, (_, i) => sleeper(`/league/${lg.id}/matchups/${i + 1}`).catch(() => [])));
  lg.matchups = weeks.map(w => (w || []).map(m => ({ roster_id: m.roster_id, matchup_id: m.matchup_id, points: m.points ?? 0 })));
  if (lg.league.status === 'complete') idbSet(key, lg.matchups);
  return lg.matchups;
}

/* ---- grading inputs: season stats (Sleeper) and 1-QB dynasty trade values (FantasyCalc) ---- */
const fresh = (c, hours) => c && Date.now() - c.at < hours * 3600e3;
const statsMem = new Map();
// season → Map(playerId → { pts, gp }) in PPR, skill positions only.
export async function loadStats(season) {
  if (statsMem.has(season)) return statsMem.get(season);
  const key = `stats:${season}`, done = season < Number(state.nfl.season);
  let c = await idbGet(key);
  if (!(c && (done ? c.final : fresh(c, 6)))) {
    try {
      const raw = await sleeper(`/stats/nfl/regular/${season}`);
      const ids = new Set(state.players.map(p => p.id)), rows = [];
      for (const [id, v] of Object.entries(raw || {})) if (ids.has(id) && v.gp) rows.push([id, v.pts_ppr || 0, v.gp]);
      c = { at: Date.now(), final: done, rows };
      idbSet(key, c);
    } catch { c = c || { rows: [] }; }
  }
  const map = new Map(c.rows.map(([id, pts, gp]) => [id, { pts, gp }]));
  statsMem.set(season, map);
  return map;
}
let valuesMem = null;
// Map(sleeper player id → dynasty value). Empty if the service can't be reached.
export async function loadValues() {
  if (valuesMem) return valuesMem;
  let c = await idbGet('values');
  if (!fresh(c, 12)) {
    try {
      const n = current().league.total_rosters || 10;
      const raw = await getJson(`https://api.fantasycalc.com/values/current?isDynasty=true&numQbs=1&numTeams=${n}&ppr=1`);
      c = { at: Date.now(), rows: raw.filter(x => x.player?.sleeperId).map(x => [x.player.sleeperId, x.value]) };
      idbSet('values', c);
    } catch { c = c || { rows: [] }; }
  }
  return (valuesMem = new Map(c.rows));
}
let marketMem = null;
// Trade values for the calculator: FantasyCalc dynasty values for players AND picks (1QB, PPR, this league's size), live with the
// daily data/values.json build as the fallback. players: sleeper id → {value, trend, age}; picks: "season:round:E|M|L|G" → value.
export async function loadMarket() {
  if (marketMem) return marketMem;
  let c = await idbGet('market2'), rows = null;
  if (fresh(c, 6)) rows = c.rows;
  else {
    try {
      const n = current().league.total_rosters || 10;
      const raw = await getJson(`https://api.fantasycalc.com/values/current?isDynasty=true&numQbs=1&numTeams=${n}&ppr=1`);
      rows = raw.map(x => ({ id: x.player?.sleeperId ? String(x.player.sleeperId) : null, espnId: x.player?.espnId ? String(x.player.espnId) : null, name: x.player?.name, pos: x.player?.position, age: x.player?.maybeAge ?? null, value: x.value, trend: x.trend30Day ?? 0 }));
      idbSet('market2', { at: Date.now(), rows });
    } catch { rows = c?.rows || null; }
  }
  if (!rows && state.values?.fc) rows = [...state.values.fc.players.map(p => ({ id: p.sleeperId, name: p.name, pos: p.pos, age: p.age, value: p.value, trend: p.trend ?? 0 })), ...state.values.fc.picks.map(p => ({ name: p.name, pos: 'PICK', value: p.value }))];
  const players = new Map(), picks = new Map();
  for (const r of rows || []) {
    if (r.pos === 'PICK') {
      const m = /^(\d{4}) (\d)\w\w(?: \((Early|Mid|Late)\))?$/.exec(r.name || '');
      if (m) picks.set(`${m[1]}:${m[2]}:${m[3] ? m[3][0] : 'G'}`, r.value);
    } else if (r.id) players.set(r.id, r);
  }
  return (marketMem = { players, picks, live: !!rows, devy: state.values?.devy || [] });
}
// Games started per player for a league's season so far: rosterId → Map(playerId → {started, healthy}).
// "Healthy" weeks are the ones he scored or started, so injury weeks don't count against him.
const startsMem = new Map();
export async function loadStarts(lg) {
  if (startsMem.has(lg.id)) return startsMem.get(lg.id);
  const n = Math.min(lastWeek(lg), scoredThrough(lg) || 0, (lg.league.settings.playoff_week_start || 15) - 1);
  const weeks = await Promise.all(Array.from({ length: n }, (_, i) => sleeper(`/league/${lg.id}/matchups/${i + 1}`).catch(() => [])));
  const out = new Map();
  for (const wk of weeks) for (const m of wk || []) {
    if (!m.points) continue;
    const t = out.get(m.roster_id) || out.set(m.roster_id, new Map()).get(m.roster_id);
    const st = new Set(m.starters || []);
    for (const id of m.players || []) {
      const pts = m.players_points?.[id] ?? 0;
      if (!st.has(id) && !pts) continue;
      const r = t.get(id) || t.set(id, { started: 0, healthy: 0 }).get(id);
      r.healthy++; if (st.has(id)) r.started++;
    }
  }
  if (lg.league.status === 'complete' || n) startsMem.set(lg.id, out);
  return out;
}
export const clearGradeCache = () => { statsMem.clear(); valuesMem = null; };

export const teamNick = abbr => TEAM_NAME[abbr] || null;
