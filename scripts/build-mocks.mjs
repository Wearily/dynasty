// Builds data/mocks-<year>.json: projected NFL drafts the Data Source's "Draft Details" can cycle through.
// Every source maps player -> projected overall pick and team. Sources:
//   - "Tankathon": Tankathon's public mock draft page (3 rounds, live-updating order). Parsed from its HTML, so it is skipped
//     (with a warning) if the page layout changes.
//   - "PFF Big Board": data/pff-board-<year>.json (entered by hand from pff.com's board: rank, position, grade; PFF has no free
//     feed). Its overall rank is laid over the same current draft order as the ESPN Board.
//   - "ESPN Board": ESPN's prospect ranking (all positions) laid over the current NFL draft order
//     (reverse of the standings: worst record picks first). Rebuilt daily, so it follows the season.
// To add a source, push another { id, name, url, picks } onto `sources` (picks: [{ name, overall, team, abbr }]).
// Usage: node scripts/build-mocks.mjs 2027
import { writeFile, readFile } from 'node:fs/promises';
import { TEAM_NAME } from '../js/util.js';

const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons';
const getJson = async url => { const r = await fetch(url.replace(/^http:/, 'https:')); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };
const attr = (list, name) => { const a = (list || []).find(x => x.name === name); const n = a ? Number(a.displayValue ?? a.value) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };
const stat = (e, name) => Number((e.stats.find(s => s.name === name) || {}).value ?? 0);

const ABBR_FIX = { WSH: 'WAS', JAC: 'JAX', LA: 'LAR', OAK: 'LV', SD: 'LAC' };
const decode = s => s.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
async function tankathon() {
  const res = await fetch('https://www.tankathon.com/nfl/mock-draft', { headers: { 'user-agent': 'Mozilla/5.0 (dynasty-sheet build)' } });
  if (!res.ok) throw new Error(`${res.status} tankathon`);
  const html = await res.text();
  const picks = [];
  for (const blk of html.split('<div class="mock-row nfl">').slice(1)) {
    const overall = Number(/mock-row-pick-number">(\d+)/.exec(blk)?.[1]);
    const logo = /\/nfl\/([a-z]+)\.svg/.exec(blk)?.[1];
    const name = /mock-row-name">([^<]+)/.exec(blk)?.[1];
    const pos = /mock-row-school-position">\s*([A-Z0-9-]+)/.exec(blk)?.[1];
    if (!overall || !logo || !name || !SKILL.has(pos)) continue;
    const abbr = ABBR_FIX[logo.toUpperCase()] || logo.toUpperCase();
    if (!TEAM_NAME[abbr]) { console.error('unknown team logo', logo); continue; }
    picks.push({ name: decode(name), overall, team: TEAM_NAME[abbr], abbr });
  }
  if (!picks.length) throw new Error('no picks parsed');
  return { id: 'tankathon', name: 'Tankathon', url: 'https://www.tankathon.com/nfl/mock-draft', note: "Tankathon's mock draft (live draft order after every game, traded picks and team needs)", picks };
}

async function build(year) {
  const sources = [];
  let teams = null;
  try {
    const st = await getJson(`https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season=${year - 1}`);
    teams = st.children.flatMap(c => c.standings.entries).map(e => ({ abbr: e.team.abbreviation, team: e.team.shortDisplayName, pct: stat(e, 'winPercent'), diff: stat(e, 'pointDifferential') }));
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
  try {
    const pff = JSON.parse(await readFile(`data/pff-board-${year}.json`, 'utf8'));
    if (teams) sources.push({ id: 'pff-board', name: 'PFF Big Board', url: pff.url, updated: pff.updated, note: `${pff.source}. Rank laid over the current NFL draft order (worst record picks first)`, picks: pff.players.filter(p => SKILL.has(p.pos)).map(p => { const t = teams[(p.rank - 1) % teams.length]; return { name: p.name, overall: p.rank, team: t.team, abbr: t.abbr }; }) });
  } catch {}
  try { sources.unshift(await tankathon()); } catch (e) { console.error('tankathon failed:', e.message); }
  const today = new Date().toISOString().slice(0, 10);
  for (const s of sources) s.updated = s.updated || today;   // live sources are rebuilt daily; hand-entered ones carry their own date
  await writeFile(`data/mocks-${year}.json`, JSON.stringify({ year, updated: today, sources }) + '\n');
  console.log(year, sources.map(s => `${s.name}: ${s.picks.length}`));
}
const now = new Date();
const years = process.argv.slice(2).map(Number).filter(Boolean);
for (const y of years.length ? years : [now.getMonth() >= 4 ? now.getFullYear() + 1 : now.getFullYear()]) await build(y);
