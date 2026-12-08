# Dynasty

The league spreadsheet as a web page: same sheets, same formulas and colours, filled from the Sleeper API instead of by hand.

Open `index.html` from any static host (GitHub Pages, Cloudflare Pages, `python3 -m http.server`). There is no build step.

## Sheets

Pick a season at the top; each season has:

| Sheet | Comes from |
| --- | --- |
| Data Source | Rookie class: names, positions, teams and NFL picks from `data/nfl-draft-<year>.json`; Sleeper rank and league-draft pick from Sleeper. The two legacy classes ('25, '26) keep their hand-entered rating columns. Newer classes ('27 on) are scored by the prospect model below. |
| Prospect model | Rating **categories** (Draft Capital, Production, Athletic Profile, Situation, Position Value, Scout), each with its own weight, and components inside each category with their own weights; both rows are editable in the header. Components are 0-10 percentiles against real data; empty ones (e.g. team situation before the draft) drop out of the overall. Hover a header for what it measures and a cell for the numbers behind it. Any cell can be overridden by typing. |
| Mock 1 | Draft order and pick ownership from Sleeper; the picks are typed in. |
| Real Results | The league's rookie draft on Sleeper (updates live while drafting). |
| Grade | One grade per pick, nudged by the drafter's positional need (relative to the rest of that roster, 5 = neutral; from the prior season's roster production in Sleeper stats, plus FantasyCalc dynasty value for the draft still to come). Before a draft: pick vs. board rank. After it: live hindsight — where the player would go in a re-draft today (60% FantasyCalc 1-QB dynasty value, 40% points per game played since) vs. where he went. |
| Draft Order | Sleeper traded picks. Before the draft order is set on Sleeper it is worked out from the standings with the league rule (toilet-bowl loser first, champion last, lower max-PF earlier within each tier). |
| Predictions | Real, Composite and Predicted standings on top; below, a team × week schedule grid (green/red = result, ✓/✗ = was your pick right, italic = pick still to play). Click a cell to predict that game. |

## Where the data lives

- **Sleeper** is called straight from the browser. League: `1354557129712754688` (override with `?league=<id>`); earlier seasons are found through `previous_league_id`.
- **`data/nfl-draft-<year>.json`** is built by `scripts/build-nfl-draft.mjs` from ESPN's draft feed. Before the NFL draft it holds ESPN's prospect ranking (shown as `~12` in the pick column, no team yet); afterwards the real picks. The workflow in `.github/workflows` rebuilds the upcoming class daily.
- **FantasyCalc** (`api.fantasycalc.com`, 1-QB dynasty values) and Sleeper season stats are also called from the browser, for the grades.
- **`data/seed.json`** is everything hand-entered in the original workbook (ratings, ranks, mock picks, grades, predictions, power rankings) plus the Sleeper-user → name map and cell colours. New owners can be named there under `owners`.
- **Cells you edit** are saved in your browser only. Use *Edits → Export / Import* to move them between devices or people.

## Not automated yet

KTC rank is typed in (KTC has no public feed). The NFL.com draft grade is not available anywhere readable; the model uses ESPN's own prospect grade instead.

### Prospect model inputs
- **Draft Capital** — expected career value of the draft slot by position (nflverse draft history 2000-2021, smoothed and made monotone; QBs discounted for a 1-QB league), plus ESPN's prospect grade.
- **Production** — college PPR points per team game, share of the offense and efficiency (last three seasons, recent weighted more) as percentiles of the prospect pool; **vs Competition** re-weights every game by opponent win % and looks at production against winning teams and schedule strength (ESPN game logs); **Availability** is games played vs. team games.
- **Athletic Profile** — own RAS-style score (size, speed, explosion, agility, strength) against every same-position combine since 2000 (nflverse); age on draft day against drafted players at the position (estimated from class year when ESPN has no birthday); PPR fit (catches per game, rushing for QBs).
- **Position Value** — points above replacement for a top finisher at the position in this league's lineup (1 QB / 2 RB / 2 WR / 1 TE / 3 FLEX, PPR), from five seasons of Sleeper scoring (`scripts/build-posvalue.mjs`). Lowers QBs and TEs, lifts RB / WR.
- **Situation** (once a team is known) — Year 1 opportunity from the players ahead of him on the depth chart (production per game, availability, age curve, injury), softened by draft capital; Future opportunity using ages and contract years remaining from ESPN; team offense volume and run/pass lean.
- Built by `scripts/build-prospects.mjs`, `build-nfl-teams.mjs` and `build-reference.mjs` (refreshed daily by the workflow); scoring lives in `js/prospect.js`.
