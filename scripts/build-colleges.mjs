// Builds data/colleges.json: every FBS/FCS school's ESPN id, name and colours (for the "university" column).
import { writeFile } from 'node:fs/promises';
const url = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams?limit=1000';
const res = await fetch(url);
if (!res.ok) throw new Error(`${res.status} ${url}`);
const d = await res.json();
const teams = d.sports[0].leagues[0].teams.map(x => x.team).filter(t => t.color);
const out = teams.map(t => ({ id: t.id, loc: t.location, name: t.displayName, short: t.shortDisplayName, abbr: t.abbreviation, color: t.color, alt: t.alternateColor || null }));
out.sort((a, b) => a.loc.localeCompare(b.loc));
await writeFile('data/colleges.json', JSON.stringify({ updated: new Date().toISOString().slice(0, 10), teams: out }) + '\n');
console.log(`${out.length} schools`);
