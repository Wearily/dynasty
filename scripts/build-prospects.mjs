// Builds data/prospects-<year>.json: college production, team context, schedule strength and per-game results
// for every skill prospect in a draft class, from ESPN's public college-football feed.
// Needs data/nfl-draft-<year>.json first (it supplies the ESPN athlete ids).
// Usage: node scripts/build-prospects.mjs 2027 [2026 ...]
import { readFile, writeFile } from 'node:fs/promises';
import { getRelease, norm, n, inches } from './lib.mjs';

const B = 'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football';
const get = async url => {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url.replace(/^http:/, 'https:')); if (r.status === 404) return null; if (r.ok) return await r.json(); } catch {}
    await new Promise(r => setTimeout(r, 300 * (i + 1)));
  }
  return null;
};
const pool = async (items, size, fn) => { const out = []; for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn))); return out; };
const stat = (res, cat, name) => res?.splits?.categories?.find(c => c.name === cat)?.stats?.find(s => s.name === name)?.value ?? 0;
const idOf = ref => /\/teams\/(\d+)/.exec(ref || '')?.[1] || null;
// PPR fantasy points from one stat block (season or game).
const pts = r => stat(r, 'passing', 'passingYards') / 25 + stat(r, 'passing', 'passingTouchdowns') * 4 - stat(r, 'passing', 'interceptions') * 2
  + stat(r, 'rushing', 'rushingYards') / 10 + stat(r, 'rushing', 'rushingTouchdowns') * 6
  + stat(r, 'receiving', 'receptions') + stat(r, 'receiving', 'receivingYards') / 10 + stat(r, 'receiving', 'receivingTouchdowns') * 6;
const block = r => ({
  gp: stat(r, 'general', 'gamesPlayed'), teamGp: Math.max(stat(r, 'rushing', 'teamGamesPlayed'), stat(r, 'passing', 'teamGamesPlayed'), stat(r, 'receiving', 'teamGamesPlayed')),
  pass: { att: stat(r, 'passing', 'passingAttempts'), cmp: stat(r, 'passing', 'completions'), yds: stat(r, 'passing', 'passingYards'), td: stat(r, 'passing', 'passingTouchdowns'), int: stat(r, 'passing', 'interceptions'), sacks: stat(r, 'passing', 'sacks') },
  rush: { att: stat(r, 'rushing', 'rushingAttempts'), yds: stat(r, 'rushing', 'rushingYards'), td: stat(r, 'rushing', 'rushingTouchdowns') },
  rec: { n: stat(r, 'receiving', 'receptions'), tgt: stat(r, 'receiving', 'receivingTargets'), yds: stat(r, 'receiving', 'receivingYards'), td: stat(r, 'receiving', 'receivingTouchdowns') },
});

// Level of competition: FBS vs everything else (FCS and below), from ESPN's FBS group. Opponents and the player's own school are tagged.
let FBS = new Set();
async function loadFbs(season) {
  const g = await get(`${B}/seasons/${season}/types/2/groups/80/teams?limit=200`);
  FBS = new Set((g?.items || []).map(i => /teams\/(\d+)/.exec(i.$ref)?.[1]).filter(Boolean));
}
const recordCache = new Map();
function winPct(season, teamId) {
  const key = `${season}:${teamId}`;
  if (!recordCache.has(key)) recordCache.set(key, (async () => {
    const rec = await get(`${B}/seasons/${season}/types/2/teams/${teamId}/record`);
    const total = rec?.items?.find(i => i.name === 'overall');
    const m = /(\d+)-(\d+)/.exec(total?.summary || total?.displayValue || '');
    return m ? { w: +m[1], l: +m[2], pct: +m[1] / Math.max(1, +m[1] + +m[2]) } : null; // null: no FBS record (FCS and below)
  })());
  return recordCache.get(key);
}
const teamCache = new Map();
function teamSeason(season, teamId) {
  const key = `${season}:${teamId}`;
  if (!teamCache.has(key)) teamCache.set(key, get(`${B}/seasons/${season}/types/2/teams/${teamId}/statistics/0`).then(r => r && { ...block(r), plays: stat(r, 'rushing', 'totalOffensivePlays'), ppg: stat(r, 'scoring', 'totalPointsPerGame'), recYds: stat(r, 'receiving', 'receivingYards') }));
  return teamCache.get(key);
}

async function games(season, id) {
  const log = await get(`${B}/seasons/${season}/athletes/${id}/eventlog`);
  const items = (log?.events?.items || []).filter(i => i.played !== false && i.statistics && i.competition);
  return (await pool(items, 6, async it => {
    const [st, comp] = await Promise.all([get(it.statistics.$ref), get(it.competition.$ref)]);
    if (!st || !comp) return null;
    const mine = String(it.teamId), me = comp.competitors?.find(c => String(c.id) === mine), opp = comp.competitors?.find(c => String(c.id) !== mine);
    if (!opp || !me) return null;
    const rec = await winPct(season, opp.id);
    return { date: (comp.date || '').slice(0, 10), opp: String(opp.id), fbs: FBS.has(String(opp.id)), oppPct: rec ? +rec.pct.toFixed(3) : null, fcs: !rec, home: me.homeAway === 'home', won: me.winner ?? null, pts: +pts(st).toFixed(2), ...block(st) };
  })).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
}

let BIRTHDAYS = {};
try { BIRTHDAYS = JSON.parse(await readFile('data/birthdays.json', 'utf8')); } catch {}

async function prospect(p, year) {
  const id = p.espnId;
  const a = await get(`${B}/athletes/${id}`);
  const out = { espnId: id, name: p.name, pos: p.pos, dob: a?.dateOfBirth?.slice(0, 10) || BIRTHDAYS[id]?.dob || null, exp: a?.experience?.years ?? null, height: a?.height || null, weight: a?.weight || null, college: p.college, collegeTeam: idOf(a?.team?.$ref), seasons: [], games: [] };
  out.level = FBS.size && out.collegeTeam ? (FBS.has(String(out.collegeTeam)) ? 'FBS' : 'FCS') : null;
  for (const season of [year - 1, year - 2, year - 3]) {
    const res = await get(`${B}/seasons/${season}/types/2/athletes/${id}/statistics/0`);
    if (!res) continue;
    const b = block(res);
    if (!b.gp) continue;
    const teamId = out.collegeTeam;
    const team = teamId ? await teamSeason(season, teamId) : null;
    const rec = teamId ? await winPct(season, teamId) : null;
    out.seasons.push({ season, ...b, ppr: +pts(res).toFixed(1), team: team && { pass: team.pass.att, rush: team.rush.att, recYds: team.recYds, passYds: team.pass.yds, rushYds: team.rush.yds, plays: team.plays, ppg: team.ppg }, teamPct: rec?.pct ?? null });
  }
  // Game logs for the two most recent seasons: results against opponents of different quality.
  for (const s of out.seasons.slice(0, 2)) for (const g of await games(s.season, id)) out.games.push({ season: s.season, ...g });
  return out;
}

let combineRows = null;
async function combineFor(year) {
  combineRows ||= await getRelease('combine').catch(() => []);
  return new Map(combineRows.filter(r => Number(r.season) === year).map(r => [norm(r.player_name), { ht: inches(r.ht), wt: n(r.wt), forty: n(r.forty), bench: n(r.bench), vertical: n(r.vertical), broad: n(r.broad_jump), cone: n(r.cone), shuttle: n(r.shuttle) }]));
}

async function build(year) {
  await loadFbs(year - 1);
  const combine = await combineFor(year);
  const file = JSON.parse(await readFile(`data/nfl-draft-${year}.json`, 'utf8'));
  let extra = [];
  for (const f of ['candidates', 'manual']) { try { extra.push(...JSON.parse(await readFile(`data/${f}-${year}.json`, 'utf8')).players); } catch {} }
  const seen = new Set(file.players.map(p => p.espnId));
  const list = [...file.players, ...extra.filter(c => !seen.has(c.espnId) && seen.add(c.espnId))].filter(p => p.espnId && ['QB', 'RB', 'WR', 'TE'].includes(p.pos));
  const players = (await pool(list, 4, async p => {
    try { const x = await prospect(p, year); const c = combine.get(norm(p.name)); if (c && Object.values(c).some(v => v != null)) x.combine = c; return x; }
    catch (e) { console.log('skip', p.name, e.message); return null; }
  })).filter(Boolean);
  await writeFile(`data/prospects-${year}.json`, JSON.stringify({ year, source: 'ESPN college-football', updated: new Date().toISOString().slice(0, 10), players }) + '\n');
  console.log(`${year}: ${players.length} prospects, ${players.reduce((a, p) => a + p.games.length, 0)} game logs`);
}

const now = new Date();
const upcoming = now.getMonth() >= 4 ? now.getFullYear() + 1 : now.getFullYear();
const years = process.argv.slice(2).map(Number).filter(Boolean);
for (const y of years.length ? years : [upcoming]) await build(y);
