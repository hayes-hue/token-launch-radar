# Token Launch Radar

A radar for protocols that record no token yet: it reads one sealed DefiLlama snapshot, prices each
pre-token protocol the way the market already prices its launched peers, ranks them by that implied
value, and gives every row a concrete farm plan.

[![Competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/hayes-hue/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/hayes-hue/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

## The model

Implied value = TVL × peer multiple × growth × tenure × reach, computed only from the snapshot's
own figures:

- **Peer multiple** — the median market-cap/TVL of launched protocols in the same category
  (categories with fewer than three launched peers use the all-market median), clamped to
  [0.08, 15].
- **Growth** — 1 + 0.55 × clamp(7-day TVL change, −45%, +135%) / 100; unreported counts as flat.
- **Tenure** — 0.70 + 0.30 × min(days tracked, 1825) / 1825; a protocol with no start date is
  scored as 540 days old.
- **Reach** — 1 + 0.025 per extra chain, up to eight.

No protocol is scored by name. The board covers all 40 watchlist protocols and adds the strongest
clean pre-token protocols below the $50M watchlist floor (178 rows on the sealed snapshot);
protocols whose token already trades are listed apart at market value and never ranked.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18+, standard library only. The run writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` into the output directory. Open `out/dashboard/index.html` in a
browser to use the dashboard: a sortable, filterable board, a per-protocol detail view with the
factor breakdown and farm plan, and a live view of launched protocols.

## Layout

- `main.ts` — the entry program: snapshot in, hand-in out.
- `lib/model.ts` — the peer-multiple model, the board builder and the farm-plan generator.
- `dashboard/` — the static dashboard (no framework, no network).
- `screenshots/` — the board, a detail view, a filtered view and the live view.
- `vendor/makefun-board.ts` — the vendored make.fun dossier library.

## License

MIT
