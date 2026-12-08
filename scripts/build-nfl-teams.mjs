// Builds data/nfl-teams.json: who is in front of a rookie on every NFL team's depth chart.
// Sleeper supplies rosters, ages, injury flags and this season's production; ESPN supplies each skill player's contract.
// Usage: node scripts/build-nfl-teams.mjs [season]
import { writeFile } from 'node:fs/promises';

const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
const json = async url => { for (let i = 0; i < 3; i++) { try { const r = await fetch(url.replace(/^http:/, 'https:')); if (r.status === 404) return null; if (r.ok) return await r.json(); } catch {} await new Promise(r => setTimeout(r, 300 * (i + 1))); } return null; };
const pool = async (items, size, fn) => { const out = []; for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn))); return out; };

const state = await json('https://api.sleeper.app/v1/state/nfl');
const season = Number(process.argv[2]) || Number(state?.league_season || state?.season);
const [players, stats] = await Promise.all([json('https://api.sleeper.app/v1/players/nfl'), json(`https://api.sleeper.app/v1/stats/nfl/regular/${season}`)]);

// Sleeper rarely carries ESPN ids, so take them from ESPN's team rosters and match on name + team.
const norm = n => (n || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
const ESPN_ABBR = { WSH: 'WAS', JAX: 'JAX' };
const espnTeams = (await json('https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams'))?.sports?.[0]?.leagues?.[0]?.teams?.map(t => t.team) || [];
const espnIds = new Map();
await pool(espnTeams, 8, async t => {
  const r = await json(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/${t.id}/roster`);
  const abbr = ESPN_ABBR[t.abbreviation] || t.abbreviation;
  for (const g of r?.athletes || []) for (const a of g.items || []) espnIds.set(`${abbr}:${norm(a.fullName)}`, String(a.id));
});
const roster = Object.values(players).filter(p => SKILL.has(p.position) && p.team && (stats?.[p.player_id]?.gp > 0 || (p.years_exp ?? 9) <= 1))
  .map(p => ({ ...p, espn_id: p.espn_id || espnIds.get(`${p.team}:${norm(p.full_name)}`) })).filter(p => p.espn_id);
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/athletes';
async function contract(p) {
  const list = await json(`${CORE}/${p.espn_id}/contracts`);
  const refs = (list?.items || []).map(i => i.$ref).filter(Boolean);
  const years = refs.map(r => Number(/contracts\/(\d{4})/.exec(r)?.[1])).filter(Boolean);
  const want = years.filter(y => y <= season).sort((a, b) => b - a)[0] ?? years.sort((a, b) => b - a)[0];
  const ref = refs.find(r => r.includes(`/contracts/${want}`));
  const c = ref ? await json(ref) : null;
  return c ? { through: c.signedThrough ?? null, left: c.yearsRemaining ?? null, salary: c.salary ?? null, owed: c.salaryRemaining ?? null } : null;
}
const contracts = new Map((await pool(roster, 16, async p => [p.player_id, await contract(p).catch(() => null)])));

const teams = {}, bench = { QB: [], RB: [], WR: [], TE: [] };
for (const p of roster) {
  const s = stats?.[p.player_id] || {};
  const row = {
    name: p.full_name, espnId: String(p.espn_id), sleeperId: p.player_id, age: p.age ?? null, exp: p.years_exp ?? null, depth: p.depth_chart_order ?? null,
    injury: p.injury_status || null, gp: s.gp || 0, ppr: +(s.pts_ppr || 0).toFixed(1), rushAtt: s.rush_att || 0, tgt: s.rec_tgt || 0, rec: s.rec || 0, passAtt: s.pass_att || 0,
    contract: contracts.get(p.player_id) || null,
  };
  (teams[p.team] ||= { pass: 0, rush: 0, tgt: 0, players: { QB: [], RB: [], WR: [], TE: [] } }).players[p.position].push(row);
  teams[p.team].pass += row.passAtt; teams[p.team].rush += row.rushAtt; teams[p.team].tgt += row.tgt;
  if (row.gp >= 6) bench[p.position].push(row.ppr / row.gp);
}
const q = a => { const s = [...a].sort((x, y) => x - y); return Array.from({ length: 101 }, (_, i) => +s[Math.min(s.length - 1, Math.round(i / 100 * (s.length - 1)))].toFixed(2)); };
for (const t of Object.values(teams)) for (const list of Object.values(t.players)) list.sort((a, b) => b.ppr - a.ppr);
await writeFile('data/nfl-teams.json', JSON.stringify({ season, updated: new Date().toISOString().slice(0, 10), source: 'Sleeper + ESPN contracts', bench: Object.fromEntries(Object.entries(bench).map(([k, v]) => [k, q(v)])), teams }) + '\n');
console.log(`${season}: ${Object.keys(teams).length} teams, ${roster.length} players, ${[...contracts.values()].filter(Boolean).length} contracts`);
