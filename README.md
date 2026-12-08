# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Bow9Chaoqun/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Bow9Chaoqun/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar v5: a fitted, held-out tested pre-token radar. It reads the sealed DefiLlama snapshot, fits a Huber-robust log-log size curve on the 128 protocols whose token already trades, fits a logistic launch-odds model with peer features (two-fold held-out AUC 0.815), ranks 197 pure pre-token protocols by expected value (fitted value × launch odds), and gives each one a costed, EV-netted farm plan. All 758 protocols are accounted for in four audited lanes.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
