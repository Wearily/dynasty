// Historical version of build-nfl-teams.mjs, for back-testing: the depth charts as they stood going into the
// <draftYear> rookie draft (rosters, ages, contracts and production from the season before it).
// Writes data/nfl-teams-<draftYear>.json in the same shape the model reads.
// Usage: node scripts/build-nfl-teams-asof.mjs 2026
import { writeFile } from 'node:fs/promises';
import { norm } from './lib.mjs';

const draftYear = Number(process.argv[2]);
const S = draftYear - 1;
const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
const json = async url => { for (let i = 0; i < 3; i++) { try { const r = await fetch(url.replace(/^http:/, 'https:')); if (r.status === 404) return null; if (r.ok) return await r.json(); } catch {} await new Promise(r => setTimeout(r, 300 * (i + 1))); } return null; };
const pool = async (items, size, fn) => { const out = []; for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn))); return out; };
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';

const [players, stats, teamList] = await Promise.all([
  json('https://api.sleeper.app/v1/players/nfl'), json(`https://api.sleeper.app/v1/stats/nfl/regular/${S}`),
  json('https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams'),
]);
const espnTeams = teamList.sports[0].leagues[0].teams.map(t => t.team);
const ABBR = { WSH: 'WAS' };
const sleeperByName = new Map();
for (const p of Object.values(players)) if (SKILL.has(p.position)) { const k = `${norm(p.full_name)}:${p.position}`; if (!sleeperByName.has(k) || (stats?.[p.player_id]?.gp || 0) > (stats?.[sleeperByName.get(k).player_id]?.gp || 0)) sleeperByName.set(k, p); }

const teams = {}, bench = { QB: [], RB: [], WR: [], TE: [] };
for (const t of espnTeams) {
  const abbr = ABBR[t.abbreviation] || t.abbreviation;
  const list = await json(`${CORE}/seasons/${S}/teams/${t.id}/athletes?limit=200`);
  const refs = (list?.items || []).map(i => i.$ref);
  const ath = (await pool(refs, 16, r => json(r))).filter(a => a && SKILL.has(a.position?.abbreviation));
  const rows = await pool(ath, 16, async a => {
    const pos = a.position.abbreviation, sp = sleeperByName.get(`${norm(a.fullName)}:${pos}`), s = (sp && stats?.[sp.player_id]) || {};
    const cl = await json(`${CORE}/athletes/${a.id}/contracts`);
    const ref = (cl?.items || []).map(i => i.$ref).find(r => r.includes(`/contracts/${S}`));
    const c = ref ? await json(ref) : null;
    const age = a.dateOfBirth ? (Date.UTC(draftYear, 3, 25) - Date.parse(a.dateOfBirth)) / 864e5 / 365.25 : a.age ?? null;
    return { name: a.fullName, pos, espnId: String(a.id), age: age == null ? null : +age.toFixed(1), injury: null, gp: s.gp || 0, ppr: +(s.pts_ppr || 0).toFixed(1), rushAtt: s.rush_att || 0, tgt: s.rec_tgt || 0, passAtt: s.pass_att || 0,
      contract: c ? { through: c.signedThrough ?? null, left: c.yearsRemaining ?? null, salary: c.salary ?? null } : null };
  });
  const T = (teams[abbr] = { pass: 0, rush: 0, tgt: 0, players: { QB: [], RB: [], WR: [], TE: [] } });
  for (const { pos, ...row } of rows) {
    T.players[pos].push(row); T.pass += row.passAtt; T.rush += row.rushAtt; T.tgt += row.tgt;
    if (row.gp >= 6) bench[pos].push(row.ppr / row.gp);
  }
  for (const l of Object.values(T.players)) l.sort((a, b) => b.ppr - a.ppr);
  process.stdout.write(`${abbr} `);
}
const q = a => { const s = [...a].sort((x, y) => x - y); return Array.from({ length: 101 }, (_, i) => +s[Math.min(s.length - 1, Math.round(i / 100 * (s.length - 1)))].toFixed(2)); };
await writeFile(`data/nfl-teams-${draftYear}.json`, JSON.stringify({ season: S, asof: draftYear, bench: Object.fromEntries(Object.entries(bench).map(([k, v]) => [k, q(v)])), teams }) + '\n');
console.log(`\n${draftYear}: ${Object.keys(teams).length} teams`);
