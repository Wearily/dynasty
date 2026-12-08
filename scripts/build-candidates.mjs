// Builds data/candidates-<year>.json: the pool of producing college juniors and seniors (found by crawling every FBS and FCS roster,
// ranked by this season's PPR points per game). Many of them won't declare, so none is added to the class automatically:
// they are only offered as autocomplete suggestions in the Data Source's add-player row, and get their college stats built
// (build-prospects.mjs) so a player you add has his numbers straight away.
// Usage: node scripts/build-candidates.mjs 2027
import { writeFile } from 'node:fs/promises';

const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football';
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football';
const QUOTA = { QB: 60, RB: 80, WR: 110, TE: 50 };   // per position, best fantasy points per game first
const get = async url => {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url.replace(/^http:/, 'https:')); if (r.status === 404) return null; if (r.ok) return await r.json(); } catch {}
    await new Promise(r => setTimeout(r, 300 * (i + 1)));
  }
  return null;
};
const pool = async (items, size, fn) => { const out = []; for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn))); return out; };
const stat = (res, cat, name) => res?.splits?.categories?.find(c => c.name === cat)?.stats?.find(s => s.name === name)?.value ?? 0;
const pts = r => stat(r, 'passing', 'passingYards') / 25 + stat(r, 'passing', 'passingTouchdowns') * 4 - stat(r, 'passing', 'interceptions') * 2
  + stat(r, 'rushing', 'rushingYards') / 10 + stat(r, 'rushing', 'rushingTouchdowns') * 6
  + stat(r, 'receiving', 'receptions') + stat(r, 'receiving', 'receivingYards') / 10 + stat(r, 'receiving', 'receivingTouchdowns') * 6;

async function build(year) {
  const season = year - 1;
  // FBS (group 80) and FCS (group 81): small-school players get drafted too.
  const teamIds = [];
  for (const group of [80, 81]) {
    const groups = await get(`${CORE}/seasons/${season}/types/2/groups/${group}/teams?limit=200`);
    teamIds.push(...(groups?.items || []).map(i => /teams\/(\d+)/.exec(i.$ref)?.[1]).filter(Boolean));
  }
  const cands = [];
  await pool(teamIds, 8, async id => {
    const r = await get(`${SITE}/teams/${id}/roster`);
    if (!r) return;
    const school = r.team?.location || r.team?.displayName;
    for (const g of r.athletes || []) for (const a of g.items || []) {
      const pos = a.position?.abbreviation;
      if (!QUOTA[pos] || (a.experience?.years ?? 0) < 3) continue;
      cands.push({ espnId: String(a.id), name: a.displayName || a.fullName, pos, college: school, collegeTeam: id, exp: a.experience.years });
    }
  });
  console.log(`${year}: ${cands.length} eligible skill players on ${teamIds.length} FBS/FCS rosters`);
  const scored = (await pool(cands, 25, async c => {
    const res = await get(`${CORE}/seasons/${season}/types/2/athletes/${c.espnId}/statistics/0`);
    const gp = stat(res, 'general', 'gamesPlayed');
    return gp ? { ...c, pts: +pts(res).toFixed(1), gp } : null;
  })).filter(Boolean);
  const out = [];
  for (const pos of Object.keys(QUOTA)) out.push(...scored.filter(c => c.pos === pos).sort((a, b) => b.pts / b.gp - a.pts / a.gp).filter(c => c.gp >= 5).slice(0, QUOTA[pos]));
  await writeFile(`data/candidates-${year}.json`, JSON.stringify({ year, updated: new Date().toISOString().slice(0, 10), players: out }) + '\n');
  console.log(`${year}: kept ${out.length}`, Object.fromEntries(Object.keys(QUOTA).map(p => [p, out.filter(c => c.pos === p).length])));
}
const now = new Date();
const years = process.argv.slice(2).map(Number).filter(Boolean);
for (const y of years.length ? years : [now.getMonth() >= 4 ? now.getFullYear() + 1 : now.getFullYear()]) await build(y);
