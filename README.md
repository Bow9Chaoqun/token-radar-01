# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Bow9Chaoqun/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Bow9Chaoqun/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar (radar-4): which protocol's token would be worth the most — fitted from the snapshot itself, and what to do about it before it launches. Expected value = fitted value × launch odds. The fitted value is a log–log regression of market cap on TVL over the 128 traded tokens that report a positive market cap, plus shrunk category offsets; the launch odds are a logistic model over all 758 protocols on log TVL, age in years, clamped 7-day growth, chain count and the ten largest category dummies. Growth and maturity were tested in the fitted-value leg and dropped there — on held-out splits they raise the error — and kept in the odds leg, where the full model reaches AUC 0.74 against 0.51 for TVL alone; a shuffled placebo is worse than every real variant. The board ranks the 197 standalone pre-token protocols by expected value; the 145 derivative, versioned or exchange no-token records are set aside with a reason each, and the 416 live-token protocols anchor the size curve and are never ranked as pre-token. All 758 protocols are accounted for.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22+, standard library only, no network. Reads the sealed snapshot, writes `board.json`, `data.js`, `dashboard/` and `screenshots/` to the output directory, plus `dossier.json` via the vendored make.fun library. The dashboard is a static dark page: Top 104 / Watchlist / All pure / Live anchors / Audit views, sortable and filterable board, per-protocol detail with factor waterfall, size-curve position, sensitivity and a six-step costed farm plan, plus a model sandbox, compare, pin, Ctrl+K jump and CSV export.

---

<sub>Entered on [make.fun](https://make.fun/?ref=crisp-heron-69-2541&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
