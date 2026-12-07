# Dynasty

The league spreadsheet as a web page: same sheets, same formulas and colours, filled from the Sleeper API instead of by hand.

Open `index.html` from any static host (GitHub Pages, Cloudflare Pages, `python3 -m http.server`). There is no build step.

## Sheets

Pick a season at the top; each season has:

| Sheet | Comes from |
| --- | --- |
| Data Source | Rookie class: names, positions, teams and NFL picks from `data/nfl-draft-<year>.json`; birthdays, Sleeper rank and league-draft pick from Sleeper; everything else is typed in. |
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

KTC rank, RAS and NFL Grade are typed in (KTC has no public feed; combine-based RAS is a possible later addition).
