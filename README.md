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
| Draft Order | Sleeper traded picks. Before the draft order is set on Sleeper it is worked out from the standings with the league rule (toilet-bowl loser first, champion last, lower max-PF earlier within each tier). |
| Predictions | Matchups, winners and records from Sleeper; click a Proj Winner cell to make a pick. |
| Dynasty Power Rankings | Typed in. |

## Where the data lives

- **Sleeper** is called straight from the browser. League: `1354557129712754688` (override with `?league=<id>`); earlier seasons are found through `previous_league_id`.
- **`data/nfl-draft-<year>.json`** is built by `scripts/build-nfl-draft.mjs` from ESPN's draft feed. Before the NFL draft it holds ESPN's prospect ranking (shown as `~12` in the pick column, no team yet); afterwards the real picks. The workflow in `.github/workflows` rebuilds the upcoming class daily.
- **`data/seed.json`** is everything hand-entered in the original workbook (ratings, ranks, mock picks, grades, predictions, power rankings) plus the Sleeper-user → name map and cell colours. New owners can be named there under `owners`.
- **Cells you edit** are saved in your browser only. Use *Edits → Export / Import* to move them between devices or people.

## Not automated yet

KTC rank, RAS and NFL Grade are typed in (KTC has no public feed; combine-based RAS is a possible later addition).
