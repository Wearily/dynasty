// The prospect model: turns real data (ESPN college stats and game logs, nflverse combine and draft history,
// Sleeper + ESPN NFL rosters and contracts) into 0-10 component scores. Pure functions, no DOM: the build
// script imports this file to compute its yardsticks and the browser imports it to score the class.
//
// Every score is a percentile against real history or the real pool of prospects, so 5 is average and 10 is elite.

export const LEVEL_FCS = 0.8;
export const MODEL_KEYS = ['capital', 'prod', 'comp', 'avail', 'ras', 'agePts', 'ppr', 'grade', 'opp1', 'opp2', 'teamOff', 'posv', 'myNeed', 'bonus'];
export const MODEL_LABELS = {
  capital: 'Draft Capital', prod: 'College Production', comp: 'vs Competition', avail: 'Availability', ras: 'Athleticism (RAS)', agePts: 'Age',
  ppr: 'PPR Fit', grade: 'ESPN Grade', opp1: 'Year 1 Opportunity', opp2: 'Future Opportunity', teamOff: 'Team Offense', posv: 'Position Value', myNeed: 'My Team Need', bonus: 'Scout Adj',
};
// Categories group the components. Each category has a weight, and each component a weight inside its category;
// both can be changed on the Data Source. A category with no data yet (e.g. team situation before the draft) drops out.
export const MODEL_CATS = [
  { key: 'capital', label: 'Draft Capital', keys: ['capital', 'grade'], weight: 0.27, inner: { capital: 0.8, grade: 0.2 } },
  { key: 'production', label: 'Production', keys: ['prod', 'comp', 'avail'], weight: 0.3, inner: { prod: 0.55, comp: 0.35, avail: 0.1 } },
  { key: 'profile', label: 'Athletic Profile', keys: ['ras', 'agePts', 'ppr'], weight: 0.18, inner: { ras: 0.4, agePts: 0.35, ppr: 0.25 } },
  { key: 'situation', label: 'Situation', keys: ['opp1', 'opp2', 'teamOff'], weight: 0.22, inner: { opp1: 0.5, opp2: 0.4, teamOff: 0.1 } },
  { key: 'position', label: 'Position Value', keys: ['posv', 'myNeed'], weight: 0.3, inner: { posv: 0.7, myNeed: 0.3 } },
  { key: 'scout', label: 'Scout', keys: ['bonus'], weight: 0, inner: { bonus: 1 } },
];
export const MODEL_SHORT = { capital: 'Draft Cap', prod: 'Production', comp: 'vs Comp', avail: 'Avail', ras: 'RAS (own)', agePts: 'Age', ppr: 'PPR Fit', grade: 'ESPN Grade', opp1: 'Yr 1 Opp', opp2: 'Future Opp', teamOff: 'Tm Offense', posv: 'Pos Value', myNeed: 'My Need', bonus: 'Scout Adj' };
export const MODEL_WEIGHTS = Object.assign({}, ...MODEL_CATS.map(c => c.inner));
export const CAT_WEIGHTS = Object.fromEntries(MODEL_CATS.map(c => [c.key, c.weight]));
export const MODEL_HELP = {
  capital: 'Expected career value of the NFL draft slot for this position (nflverse draft history 2000-2021, smoothed). 1-QB league, so quarterbacks are discounted. Uses the ESPN rank as a projected slot before the draft.',
  prod: 'College fantasy points per team game, share of the offense and efficiency, as a percentile of every prospect in the pool. The last season counts most (65 / 22 / 13), unless he was hurt in it (then rates are per game played and the season counts half); seasons spent on the bench are ignored.',
  comp: 'Production weighted by opponent quality (opponent win %), production against winning teams, and strength of schedule. Built from ESPN game logs of the last two seasons.',
  avail: 'Share of team games played over the last three college seasons (recent seasons count more). Bench years with little playing time are ignored, so only real missed time counts.',
  ras: 'Own RAS-style score: size, speed, explosion and agility percentiles against every same-position combine since 2000 (nflverse). Blank until the player has combine numbers.',
  agePts: 'Age on draft day against the ages of drafted players at the position. Younger scores higher. Estimated from college class year when ESPN has no birthday.',
  ppr: 'PPR fit: catches per team game (RB / WR / TE) or rushing yards per game (QB, dual-threat value), as a percentile of the pool.',
  grade: "ESPN's own prospect grade (0-100 scaled to 10). The NFL.com draft grade is not published anywhere that can be read automatically.",
  opp1: 'Year 1 opportunity: how weak the weakest starter at his position on the drafting team is (production per game, availability, age, injury), softened by draft capital, since early picks play regardless.',
  opp2: 'Future opportunity: the same view two seasons out, using ages and contract years remaining of the players in front of him (expiring or aging veterans open the door).',
  posv: 'Fantasy position value for this league (1 QB / 2 RB / 2 WR / 1 TE / 3 FLEX, PPR, 10 teams): points above replacement of a top finisher at the position, from five seasons of real Sleeper PPR scoring. RB and WR score highest, QB and TE far lower.',
  myNeed: 'Optional: how badly the fantasy team picked in the top bar needs this position, relative to the rest of its own roster (5 = neutral). Blank until a team is chosen; when blank it is left out of the overall.',
  teamOff: 'Drafting team offense: volume of plays and how much the team leans toward his position (rush-heavy helps RBs, pass-heavy helps QB / WR / TE).',
  bonus: 'Your own adjustment (0-10). Leave blank to ignore.',
};

const clamp = (v, lo = 0, hi = 10) => Math.max(lo, Math.min(hi, v));
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const finite = v => typeof v === 'number' && Number.isFinite(v);

// Fraction (0-1) of a 101-point quantile array at or below v, interpolated.
export function pctOf(q, v) {
  if (!q || !finite(v)) return null;
  if (v <= q[0]) return 0;
  if (v >= q[100]) return 1;
  let lo = 0, hi = 100;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (q[mid] <= v) lo = mid; else hi = mid; }
  const span = q[hi] - q[lo];
  return (lo + (span > 0 ? (v - q[lo]) / span : 0)) / 100;
}
export const quantiles = arr => {
  const a = arr.filter(finite).sort((x, y) => x - y);
  return a.length < 8 ? null : Array.from({ length: 101 }, (_, i) => +a[Math.min(a.length - 1, Math.round(i / 100 * (a.length - 1)))].toFixed(4));
};

/* ---------- college production ---------- */

// The last season matters most (65 / 22 / 13), unless the player was hurt in it:
//  - hurt: missed 30%+ of team games but produced like a starter when on the field. His rates are per game played
//    and the season counts half, so an injury year doesn't sink him or crown him.
//  - not a factor: an earlier season spent on the bench (few games, little output) says nothing about ability and is left out,
//    so a late bloomer isn't averaged down by years he never got a chance.
const SEASON_W = [0.65, 0.22, 0.13];
const roleMin = pos => (pos === 'QB' ? 10 : 6);   // PPR per game played that marks a starter-level role
const playedPg = x => (x.gp ? x.ppr / x.gp : 0);
const share = x => (x.teamGp ? x.gp / x.teamGp : 1);
const isHurt = (x, pos) => share(x) < 0.7 && playedPg(x) >= roleMin(pos);
const isBench = (x, i, pos) => i > 0 && share(x) < 0.5 && playedPg(x) < roleMin(pos);
const seasonW = (x, i, pos) => (isBench(x, i, pos) ? 0 : SEASON_W[i] * (isHurt(x, pos) ? 0.5 : 1));
const per = (n, d) => (d > 0 ? n / d : null);

// The raw measurements a prospect is scored on. Higher is better for every one.
export function metrics(p) {
  const S = (p.seasons || []).slice(0, 3);
  const wavg = f => {
    let s = 0, w = 0;
    S.forEach((x, i) => { const v = f(x), sw = seasonW(x, i, p.pos); if (finite(v) && sw > 0) { s += v * sw; w += sw; } });
    return w ? s / w : null;
  };
  // Per team game, or per game played for a season lost to injury.
  const g = x => (isHurt(x, p.pos) ? x.gp : x.teamGp || x.gp || 1);
  const m = {};
  m.ppg = wavg(x => per(x.ppr, g(x)));
  m.recPg = wavg(x => per(x.rec.n, g(x)));
  m.rushPg = wavg(x => per(x.rush.yds, g(x)));
  m.tdPg = wavg(x => per(x.rush.td + x.rec.td + x.pass.td, g(x)));
  if (p.pos === 'QB') {
    m.eff = wavg(x => per(x.pass.yds + 20 * x.pass.td - 45 * x.pass.int, x.pass.att)); // adjusted yards per attempt
    m.share = wavg(x => per(x.pass.cmp, x.pass.att));                                  // completion %
  } else if (p.pos === 'RB') {
    m.eff = wavg(x => per(x.rush.yds, x.rush.att));
    m.share = wavg(x => x.team ? per(x.rush.yds + x.rec.yds, x.team.rushYds + x.team.passYds) : null);
  } else {
    m.eff = wavg(x => x.team ? per(x.rec.yds, x.team.pass) : null);                    // receiving yards per team pass attempt
    m.share = wavg(x => x.team ? per(x.rec.yds, x.team.recYds) : null);
  }
  // Availability: share of team games played, weighted like production, ignoring bench years.
  let aw = 0, as = 0;
  S.forEach((x, i) => { if (!isBench(x, i, p.pos)) { aw += SEASON_W[i]; as += SEASON_W[i] * share(x); } });
  m.availRate = aw ? as / aw : null;
  // Competition: every game weighted by the opponent's win %, and production against winning teams.
  const gl = (p.games || []).filter(x => x.gp > 0);
  const ow = x => (x.fbs === false ? Math.min(x.oppPct ?? 0.2, 0.3) : (x.oppPct ?? 0.2));   // a non-FBS opponent counts as a weak one whatever its record
  const sw = gl.reduce((a, x) => a + 0.4 + ow(x), 0);
  m.adjPpg = sw ? gl.reduce((a, x) => a + x.pts * (0.4 + ow(x)), 0) / sw : null;
  const good = gl.filter(x => ow(x) >= 0.6);
  m.vsGood = good.length >= 3 ? mean(good.map(x => x.pts)) : null;
  m.sos = gl.length >= 6 ? mean(gl.map(ow)) : null;
  m.games = gl.length;
  return m;
}

export function ageAtDraft(p, draftYear) {
  if (p.dob) return { age: (Date.UTC(draftYear, 3, 25) - Date.parse(p.dob)) / 864e5 / 365.25, est: false };
  if (finite(p.exp)) return { age: 18.6 + p.exp, est: true };
  return null;
}

// Combine measurements -> 0-10, same four families as the official RAS: size, speed, explosion, agility.
export function athleticScore(pos, c, ref) {
  const R = ref?.combine?.[pos];
  if (!R || !c) return null;
  const hi = (k, v) => pctOf(R[k], v);
  const lo = (k, v) => { const x = pctOf(R[k], v); return x == null ? null : 1 - x; };
  const cat = a => { const v = a.filter(finite); return v.length ? mean(v) : null; };
  const speedScore = c.wt && c.forty ? (c.wt * 200) / c.forty ** 4 : null;
  const fam = {
    size: cat([hi('ht', c.ht), hi('wt', c.wt)]),
    speed: cat([lo('forty', c.forty), hi('speedScore', speedScore)]),
    explosion: cat([hi('vertical', c.vertical), hi('broad', c.broad)]),
    agility: cat([lo('cone', c.cone), lo('shuttle', c.shuttle)]),
    strength: pos === 'RB' || pos === 'TE' ? cat([hi('bench', c.bench)]) : null,
  };
  const have = Object.values(fam).filter(finite);
  if (have.length < 2 || !finite(fam.speed)) return null;
  return { score: 10 * mean(have), fam };
}

/* ---------- NFL team context ---------- */

const AGE_CURVE = {
  RB: [[25, 1], [26, 0.95], [27, 0.85], [28, 0.7], [29, 0.5], [31, 0.3]],
  WR: [[29, 1], [30, 0.9], [31, 0.75], [32, 0.6], [34, 0.4]],
  TE: [[30, 1], [31, 0.9], [32, 0.75], [34, 0.5]],
  QB: [[35, 1], [36, 0.9], [37, 0.8], [40, 0.5]],
};
export const ageFactor = (pos, age) => {
  const c = AGE_CURVE[pos];
  if (!c || !finite(age)) return 0.9;
  if (age <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (age <= c[i][0]) { const [a0, f0] = c[i - 1], [a1, f1] = c[i]; return f0 + (f1 - f0) * (age - a0) / (a1 - a0); }
  return c[c.length - 1][1];
};
const contractFactor = c => (!c ? 0.6 : c.left == null ? 0.6 : c.left >= 3 ? 1 : c.left === 2 ? 0.85 : c.left === 1 ? 0.5 : 0.25);
const STARTERS = { QB: 1, RB: 1, WR: 3, TE: 1 };

// How strong each incumbent is right now (0-1): production per game vs. the league's players at the position,
// discounted for missed games, age and injury.
function incumbents(pos, team, rookieId, bench, maxGp) {
  return (team.players?.[pos] || []).filter(x => x.espnId !== rookieId).map(x => {
    const ppg = x.gp ? x.ppr / x.gp : 0;
    const base = pctOf(bench?.[pos], ppg) ?? 0.3;
    const avail = clamp(maxGp ? x.gp / maxGp : 1, 0.2, 1);
    const inj = /IR|PUP|Out|Doubtful/i.test(x.injury || '') ? 0.6 : 1;
    return { ...x, now: base * (0.55 + 0.45 * avail) * inj * ageFactor(pos, x.age), base, inj };
  }).sort((a, b) => b.now - a.now);
}

export function opportunity(pos, abbr, rookieId, capital, teams) {
  const team = teams?.teams?.[{ WSH: 'WAS', JAC: 'JAX', LA: 'LAR', OAK: 'LV' }[abbr] || abbr];
  if (!team) return null;
  const maxGp = Math.max(1, ...Object.values(teams.teams).flatMap(t => Object.values(t.players).flat().map(x => x.gp)));
  const list = incumbents(pos, team, rookieId, teams.bench, maxGp);
  const k = STARTERS[pos] || 1;
  const strengthK = arr => arr.length >= k ? arr[k - 1] : 0;
  const nowS = list.map(x => x.now).sort((a, b) => b - a);
  const futS = list.map(x => x.now * (ageFactor(pos, (x.age ?? 27) + 2) / Math.max(0.01, ageFactor(pos, x.age ?? 27))) * contractFactor(x.contract)).sort((a, b) => b - a);
  const cap = clamp((capital ?? 3) / 10, 0, 1);
  const soften = 1 - 0.6 * cap; // a high pick plays no matter who is ahead
  const y1 = clamp(10 * (1 - strengthK(nowS) * soften));
  const y2 = clamp(10 * (1 - strengthK(futS) * (1 - 0.35 * cap)));
  const lead = list[k - 1];
  const why = list.length
    ? `Ahead of him: ${list.slice(0, Math.max(k, 2)).map(x => `${x.name} (${x.age ?? '?'}, ${x.gp ? (x.ppr / x.gp).toFixed(1) : '0'} PPG${x.contract ? `, signed thru ${x.contract.through}` : ''}${/IR|PUP|Out/i.test(x.injury || '') ? ', hurt' : ''})`).join('; ')}`
    : 'Nobody of note at the position';
  // Team offense: volume of plays and lean toward the position.
  const plays = (t) => t.pass + t.rush;
  const all = Object.values(teams.teams);
  const volQ = quantiles(all.map(plays)), leanQ = pos === 'RB' ? quantiles(all.map(t => t.rush / Math.max(1, plays(t)))) : quantiles(all.map(t => t.pass / Math.max(1, plays(t))));
  const lean = pos === 'RB' ? team.rush / Math.max(1, plays(team)) : team.pass / Math.max(1, plays(team));
  const off = volQ && leanQ ? 10 * (0.5 * pctOf(volQ, plays(team)) + 0.5 * pctOf(leanQ, lean)) : null;
  return { opp1: y1, opp2: y2, teamOff: off, why, lead: lead?.name || null };
}

/* ---------- the score sheet for one prospect ---------- */

export function draftCapital(pos, pick, ref, qbFactor = 0.8) {
  const E = ref?.expectedAv?.[pos];
  if (!E || !finite(pick) || pick < 1) return null;
  const floor = Math.min(...Object.values(ref.expectedAv).map(a => a[a.length - 1]));
  const top = Math.max(...['RB', 'WR', 'TE'].map(p => ref.expectedAv[p][0]));
  const v = (E[Math.min(E.length, Math.round(pick)) - 1] - floor) / (top - floor);
  return clamp(10 * v * (pos === 'QB' ? qbFactor : 1));
}

export function scoreProspect({ pros, pos, pick, abbr, draftYear, espnGrade, ref, teams }) {
  const out = { why: {} };
  const R = ref || {};
  const m = pros ? metrics(pros) : null;
  const B = R.bench?.[pos] || {};
  const pc = (k, v) => pctOf(B[k], v);
  const mix = parts => { const ok = parts.filter(([, v]) => finite(v)); const w = ok.reduce((a, [x]) => a + x, 0); return w ? ok.reduce((a, [x, v]) => a + x * v, 0) / w : null; };

  out.capital = draftCapital(pos, pick, R);
  if (m) {
    // Level of competition: FCS-and-below production is discounted, as the drafted-player data shows far fewer of them go early.
    const lvl = pros.level === 'FCS' ? LEVEL_FCS : 1;
    const prod = mix([[0.5, pc('ppg', m.ppg)], [0.25, pc('share', m.share)], [0.2, pc('eff', m.eff)], [0.05, pc('tdPg', m.tdPg)]]);
    out.prod = prod == null ? null : 10 * prod * lvl;
    const S = pros.seasons[0];
    if (S) out.why.prod = `${S.season}: ${S.gp} GP, ${S.rec.n} rec / ${S.rec.yds} rec yds, ${S.rush.att} rush / ${S.rush.yds} rush yds, ${S.pass.att ? `${S.pass.yds} pass yds / ${S.pass.td} TD, ` : ''}${(S.ppr / (S.teamGp || S.gp)).toFixed(1)} PPR per team game`;
    const comp = mix([[0.55, pc('adjPpg', m.adjPpg)], [0.25, pc('vsGood', m.vsGood) ?? pc('adjPpg', m.adjPpg)], [0.2, pc('sos', m.sos)]]);
    out.comp = comp == null ? null : 10 * comp * lvl;
    if (lvl < 1) out.why.comp = `Plays below FBS: production and competition are discounted ${Math.round((1 - lvl) * 100)}%. ` + (out.why.comp || '');
    if (m.games) out.why.comp = `${m.games} games logged: ${m.adjPpg?.toFixed(1)} opponent-adjusted PPR/game${m.vsGood != null ? `, ${m.vsGood.toFixed(1)} vs. winning teams` : ''}, schedule strength ${m.sos != null ? Math.round(m.sos * 100) + '% opp win' : 'n/a'}`;
    out.avail = m.availRate == null ? null : clamp(10 * (m.availRate - 0.55) / 0.45);
    if (m.availRate != null) out.why.avail = `${Math.round(m.availRate * 100)}% of team games played over the last ${Math.min(3, pros.seasons.length)} seasons`;
    const ppr = pos === 'QB' ? pc('rushPg', m.rushPg) : pc('recPg', m.recPg);
    out.ppr = ppr == null ? null : 10 * ppr * lvl;
    const a = ageAtDraft(pros, draftYear);
    if (a) {
      const q = R.draftAge?.[pos];
      const p = pctOf(q, a.age);
      out.agePts = p == null ? null : 10 * (1 - p);
      out.age = a.age; out.ageEst = a.est;
      out.why.agePts = `${a.age.toFixed(1)} on draft day${a.est ? ' (estimated from college class year)' : ''}`;
    }
    const ath = athleticScore(pos, pros.combine, R);
    if (ath) { out.ras = ath.score; out.why.ras = Object.entries(ath.fam).filter(([, v]) => finite(v)).map(([k, v]) => `${k} ${(v * 10).toFixed(1)}`).join(', '); }
  }
  const pv = R.posValue?.score?.[pos];
  if (finite(pv)) { out.posv = pv; out.why.posv = `${pos}: ${R.posValue.vor[pos]} PPR points above a replacement starter for a top-8 finisher (${R.posValue.lineup})`; }
  if (finite(espnGrade)) out.grade = clamp(espnGrade / 10);
  if (abbr) {
    const o = opportunity(pos, abbr, pros?.espnId, out.capital, teams);
    if (o) { out.opp1 = o.opp1; out.opp2 = o.opp2; out.teamOff = o.teamOff; out.why.opp1 = o.why; out.why.opp2 = o.why; }
  }
  return out;
}

// Category scores and the overall: a weighted mean inside each category, then across categories (empties skipped).
export function blend(scores, weights, catWeights) {
  const cats = {};
  let sum = 0, w = 0;
  for (const c of MODEL_CATS) {
    const ok = c.keys.filter(k => finite(scores[k]) && (weights[k] ?? c.inner[k]) > 0);
    const iw = ok.reduce((a, k) => a + (weights[k] ?? c.inner[k]), 0);
    cats[c.key] = iw ? ok.reduce((a, k) => a + scores[k] * (weights[k] ?? c.inner[k]), 0) / iw : null;
    const cw = catWeights?.[c.key] ?? c.weight;
    if (cats[c.key] != null && cw > 0) { sum += cats[c.key] * cw; w += cw; }
  }
  return { overall: w ? sum / w : null, cats };
}
