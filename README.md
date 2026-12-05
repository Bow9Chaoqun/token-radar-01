# Launch Radar — fitted, held-out tested pre-token radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Bow9Chaoqun/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Bow9Chaoqun/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Which pre-token protocol is worth farming next, and what do I do about it?** This entry answers
with a model that had to earn its terms out of sample: a value model fitted on the snapshot's 128
trading tokens (log-log size curve + shrunk category offsets, two-fold held-out retention with a
shuffled placebo control) times a launch-odds model (logistic, read as a 12-month hazard given no
token so far). The board ranks 265 pre-token protocols by expected value; all 758 snapshot
protocols are accounted for in named lanes.

## Key findings (snapshot 2026-11-14)

- **Top pick: Polymarket International** — $24.1M expected value (fitted $60.4M × 40% launch odds),
  rank range 1–4 under coefficient perturbation.
- Held-out median error **0.86** vs **0.91** for TVL alone; launch-odds AUC **0.78** held out.
- Category is the only term besides size that survives held-out testing; chain breadth, age and
  7-day momentum do not, and neither does the shuffled placebo.
- Risk Curators carry the largest fitted values but the lowest launch odds (3–9%); Prediction
  Market and Basis Trading combine value with odds above 30%.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
node check-local.mjs --input <snapshot.json>   # determinism + gate self-checks
```

Node 22+, standard library only. Two runs over the same snapshot are byte-identical.

## How it works

- `lib/stats.ts` — ridge least squares, logistic regression, held-out scoring, placebo shuffle.
- `lib/model.ts` — lanes (ranked / anchors / set aside with reasons), value fit with term
  retention, odds fit with hazard read, farm economics (2%-of-FDV pool, square-root dilution),
  rank ranges under perturbation.
- `dashboard/` — static page, no network: cover with self-checks, filterable board, detail drawer
  with size-curve scatter and factor waterfall, sandbox, budget placer, methodology and the
  full 758-protocol audit.
- `vendor/makefun-board.ts` — make.fun's dossier library, byte for byte.

Implied values are this entry's own model claim. "Pre-token" means the sealed snapshot records no
token; a protocol may have launched since.

Bounty: https://make.fun/bounty/token-radar-01
