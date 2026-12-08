// Builds data/nfl-draft-<year>.json from ESPN's public draft feeds.
// After the NFL draft: every pick (team, round, overall). Before it: ESPN's prospect board (rank only, no team).
// Usage: node scripts/build-nfl-draft.mjs 2027 [2026 ...]   (defaults to the upcoming class)
import { writeFile, mkdir, readFile } from 'node:fs/promises';

const SKILL = new Set(['QB', 'RB', 'WR', 'TE', 'FB']);
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/draft';
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons';

async function getJson(url) {
  const res = await fetch(url.replace(/^http:/, 'https:'));
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
const attr = (list, name) => {
  const a = (list || []).find(x => x.name === name);
  const n = a ? Number(a.displayValue ?? a.value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

// ESPN's draft feed has no player link for some prospects (so no headshot id): find them on their college roster by name.
const COLLEGE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons';
const norm = s => (s || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
const rosters = new Map();
async function collegeRoster(collegeId, year) {
  if (!rosters.has(collegeId)) {
    const map = new Map();
    for (const season of [year - 1, year - 2]) {
      try {
        const list = await getJson(`${COLLEGE}/${season}/teams/${collegeId}/athletes?limit=300`);
        for (let i = 0; i < list.items.length; i += 15) {
          const batch = await Promise.all(list.items.slice(i, i + 15).map(r => getJson(r.$ref).catch(() => null)));
          for (const a of batch) if (a?.id && !map.has(norm(a.displayName))) map.set(norm(a.displayName), String(a.id));
        }
      } catch {}
    }
    rosters.set(collegeId, map);
  }
  return rosters.get(collegeId);
}

async function build(year) {
  const site = await getJson(`${SITE}?season=${year}`);
  const posById = Object.fromEntries((site.positions || []).map(p => [p.id, p.abbreviation]));
  const teamById = Object.fromEntries((site.teams || []).map(t => [t.id, t]));
  const players = [];
  const made = (site.picks || []).filter(p => p.athlete);

  if (made.length) {
    for (const p of made) {
      const pos = posById[p.athlete.position?.id];
      if (!SKILL.has(pos)) continue;
      const team = teamById[p.teamId] || {};
      players.push({
        espnId: p.athlete.alternativeId || p.athlete.link?.match(/\/id\/(\d+)/)?.[1] || null, name: p.athlete.displayName, pos, college: p.athlete.team?.shortDisplayName || p.athlete.team?.location || null,
        overall: p.overall, round: p.round, pick: p.pick, team: team.name || null, teamAbbr: team.abbreviation || null,
        espnRank: attr(p.athlete.attributes, 'overall'), espnPosRank: attr(p.athlete.attributes, 'rank'), espnGrade: attr(p.athlete.attributes, 'grade'),
      });
    }
  } else {
    const list = await getJson(`${CORE}/${year}/draft/athletes?limit=1000`);
    const refs = list.items.map(i => i.$ref);
    for (let i = 0; i < refs.length; i += 12) {
      const batch = await Promise.all(refs.slice(i, i + 12).map(r => getJson(r).catch(() => null)));
      for (const a of batch) {
        if (!a || !SKILL.has(a.position?.abbreviation)) continue;
        let college = null;
        let espnId = (a.links || []).map(l => l.href?.match(/\/id\/(\d+)/)?.[1]).find(Boolean) || a.alternativeId || null;
        const collegeId = a.college?.$ref?.match(/colleges\/(\d+)/)?.[1];
        if (!espnId && collegeId) espnId = (await collegeRoster(collegeId, year)).get(norm(a.displayName)) || null;
        if (a.college?.$ref) college = await getJson(a.college.$ref).then(c => c.shortName || c.name).catch(() => null);
        players.push({
          espnId, name: a.displayName, pos: a.position.abbreviation, college,
          overall: null, round: null, pick: null, team: null, teamAbbr: null,
          espnRank: attr(a.attributes, 'overall'), espnPosRank: attr(a.attributes, 'rank'), espnGrade: attr(a.attributes, 'grade'),
        });
      }
    }
    // ESPN ranks only its top ~100 prospects: add the producing juniors and seniors found by build-candidates.mjs (unranked).
    try {
      const have = new Set(players.flatMap(p => [p.espnId, norm(p.name)]).filter(Boolean));
      const extra = JSON.parse(await readFile(`data/candidates-${year}.json`, 'utf8')).players;
      for (const c of extra) {
        if (have.has(c.espnId) || have.has(norm(c.name))) continue;
        players.push({ espnId: c.espnId, name: c.name, pos: c.pos, college: c.college, overall: null, round: null, pick: null, team: null, teamAbbr: null, espnRank: null, espnPosRank: null, espnGrade: null, source: 'stats' });
      }
    } catch {}
    players.sort((a, b) => (a.espnRank ?? 9999) - (b.espnRank ?? 9999));
  }
  const out = { year, state: made.length ? 'post' : 'pre', source: 'ESPN', updated: new Date().toISOString().slice(0, 10), players };
  await mkdir('data', { recursive: true });
  await writeFile(`data/nfl-draft-${year}.json`, JSON.stringify(out, null, 1) + '\n');
  console.log(`${year}: ${out.state}, ${players.length} skill players`);
}

const now = new Date();
const upcoming = now.getMonth() >= 4 ? now.getFullYear() + 1 : now.getFullYear();
const years = process.argv.slice(2).map(Number).filter(Boolean);
for (const y of years.length ? years : [upcoming]) await build(y);
