# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/marley4bo/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/marley4bo/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built from DefiLlama's sealed protocol snapshot. It fits a valuation model on the protocols that already trade (category medians of market-cap/TVL, shrunk toward the global median), then applies it to every pre-token protocol — adjusted for 7-day TVL growth, protocol age and TVL scale — to rank 245 candidates by implied launch value. The board covers all 40 watchlist protocols, and every row carries a concrete, costed farm plan. The static dashboard (no network needed) offers a sortable, filterable board, a per-protocol detail view with the full valuation breakdown, and an already-trading view for comparison.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=gv023v8p&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
