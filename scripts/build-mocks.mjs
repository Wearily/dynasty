// Builds data/mocks-<year>.json: projected NFL drafts the Data Source's "Draft Details" can cycle through.
// Every source maps player -> projected overall pick and team. Sources:
//   - "ESPN Board": ESPN's prospect ranking (all positions) laid over the current NFL draft order
//     (reverse of the standings: worst record picks first). Rebuilt daily, so it follows the season.
// To add a source, push another { id, name, url, picks } onto `sources` (picks: [{ name, overall, team, abbr }]).
// Usage: node scripts/build-mocks.mjs 2027
import { writeFile } from 'node:fs/promises';

const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons';
const getJson = async url => { const r = await fetch(url.replace(/^http:/, 'https:')); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };
const attr = (list, name) => { const a = (list || []).find(x => x.name === name); const n = a ? Number(a.displayValue ?? a.value) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };
const stat = (e, name) => Number((e.stats.find(s => s.name === name) || {}).value ?? 0);

async function build(year) {
  const sources = [];
  try {
    const st = await getJson(`https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season=${year - 1}`);
    const teams = st.children.flatMap(c => c.standings.entries).map(e => ({ abbr: e.team.abbreviation, team: e.team.shortDisplayName, pct: stat(e, 'winPercent'), diff: stat(e, 'pointDifferential') }));
    teams.sort((a, b) => a.pct - b.pct || a.diff - b.diff);
    const list = await getJson(`${CORE}/${year}/draft/athletes?limit=1000`);
    const athletes = [];
    for (let i = 0; i < list.items.length; i += 12) {
      const batch = await Promise.all(list.items.slice(i, i + 12).map(r => getJson(r.$ref).catch(() => null)));
      for (const a of batch) if (a) athletes.push({ name: a.displayName, pos: a.position?.abbreviation, rank: attr(a.attributes, 'overall') });
    }
    athletes.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999));
    const picks = [];
    athletes.forEach((a, i) => {
      if (!SKILL.has(a.pos)) return;
      const t = teams[i % teams.length];
      picks.push({ name: a.name, overall: i + 1, team: t.team, abbr: t.abbr });
    });
    sources.push({ id: 'espn-board', name: 'ESPN Board', url: 'https://www.espn.com/nfl/draft/', note: 'ESPN prospect ranking laid over the current NFL draft order (worst record picks first)', picks });
  } catch (e) { console.error('espn-board failed:', e.message); }
  await writeFile(`data/mocks-${year}.json`, JSON.stringify({ year, updated: new Date().toISOString().slice(0, 10), sources }) + '\n');
  console.log(year, sources.map(s => `${s.name}: ${s.picks.length}`));
}
const now = new Date();
const years = process.argv.slice(2).map(Number).filter(Boolean);
for (const y of years.length ? years : [now.getMonth() >= 4 ? now.getFullYear() + 1 : now.getFullYear()]) await build(y);
