// Builds data/values.json: market trade values for the trade calculator.
//  fc   : FantasyCalc dynasty values (1QB, PPR, 10 teams, i.e. this league's format): players and draft picks.
//  devy : KeepTradeCut devy (college) values: the market for prospects before they are drafted (a different scale from dynasty).
// Usage: node scripts/build-values.mjs
import { writeFile } from 'node:fs/promises';
import { norm } from './lib.mjs';

const getText = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.text(); };
// Pull a JS array literal assigned to `var <name> =` out of a page: bracket-match, string-aware.
function arrayVar(html, name) {
  const at = html.indexOf(`var ${name}`);
  if (at < 0) return null;
  let i = html.indexOf('[', at);
  const start = i;
  let depth = 0, str = null;
  for (; i < html.length; i++) {
    const c = html[i];
    if (str) { if (c === '\\') i++; else if (c === str) str = null; continue; }
    if (c === '"' || c === "'") str = c;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  return null;
}

async function fantasyCalc() {
  const rows = JSON.parse(await getText('https://api.fantasycalc.com/values/current?isDynasty=true&numQbs=1&numTeams=10&ppr=1'));
  const players = [], picks = [];
  for (const x of rows) {
    const p = x.player;
    if (p.position === 'PICK') picks.push({ name: p.name, value: x.value });
    else players.push({ sleeperId: p.sleeperId ? String(p.sleeperId) : null, name: p.name, pos: p.position, team: p.maybeTeam || null, age: p.maybeAge ?? null, value: x.value, trend: x.trend30Day ?? null, tier: x.maybeTier ?? null });
  }
  return { players, picks };
}
// KTC devy: the top of the public rankings page, as served (all pages, ~200 players). Players below that are valued by our own model instead.
async function ktcDevy() {
  const out = [];
  for (let page = 0; page < 12; page++) {   // 50 players a page; stop at the first empty one
    const before = out.length;
    parseDevy(await getText(`https://keeptradecut.com/devy-rankings?page=${page}`), out);
    if (out.length === before) break;
  }
  return out;
}
function parseDevy(html, out) {
  const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/\s+/g, ' ').trim();
  for (const blk of html.split('class="onePlayer"').slice(1)) {
    const g = re => { const m = re.exec(blk); return m ? text(m[1]) : null; };
    const name = g(/class="player-name">\s*<p>\s*<a[^>]*>(.*?)<\/a>/s), school = g(/class="player-team">(.*?)<\/span>/s);
    const pos = (g(/class="position-team">\s*<p class="position">(.*?)<\/p>/s) || '').replace(/\d+$/, ''), value = Number(g(/class="value">\s*<p>(.*?)<\/p>/s));
    const tier = Number((g(/class="player-info">\s*<p class="position">(.*?)<\/p>/s) || '').replace(/\D/g, '')) || null;
    const yr = /class="position-team">.*?(20\d\d)/s.exec(blk)?.[1];
    if (name && value) out.push({ name, pos, school, draftYear: yr ? Number(yr) : null, value, tier, trend: Number(g(/class="trend">\s*<p[^>]*>(.*?)<\/p>/s)) || 0 });
  }
}

const out = { updated: new Date().toISOString().slice(0, 10) };
try { Object.assign(out, { fc: await fantasyCalc() }); console.log('FantasyCalc:', out.fc.players.length, 'players,', out.fc.picks.length, 'picks'); } catch (e) { console.log('FantasyCalc failed:', e.message); }
try { out.devy = await ktcDevy(); console.log('KTC devy:', out.devy.length); } catch (e) { console.log('KTC devy failed:', e.message); }
if (out.fc || out.devy) await writeFile('data/values.json', JSON.stringify(out) + '\n');
