# mkfn-sol_hourly3: regime-gated hourly Solana bot

[![bounty](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/aditisstillalive/mkfn-sol_hourly3/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/aditisstillalive/mkfn-sol_hourly3/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)

An entry to the make.fun bounty **Free Solana Hourly Bars Sprint: 72h Net PnL**. It is scored on
net PnL (USDC) over a 72-hour forward window of hourly bars for FARTCOIN, JITOSOL, POPCAT, RAY, SOL,
WETH and WIF, and is paid only above the buy-and-hold baseline.

## Idea

Buy-and-hold's equal book is the neutral position. The bot holds that book while the hourly trend
is up, so it keeps pace in rallies, and steps aside when the trend breaks, so it loses less in
sell-offs:

| Subsystem | File | Job |
|---|---|---|
| TrendTracker | `src/signals.ts` | EMA 6/48 spread of log price, scored in its own random-walk standard deviations |
| RegimeBook | `src/regime.ts` | market gate on the equal-weight basket (off at z < −1.5), a hysteresis gate per asset |
| allocate | `src/allocator.ts` | regime + guard → target weights inside `hello.caps`, mild 24h momentum tilt, half of a dropped slice redistributed, ceiling water-fill |
| DrawdownGuard | `src/risk.ts` | ramps exposure from 1 at 14% drawdown to 0 at 21%, then latches flat (guardrail: 25%) |
| planOrders | `src/execution.ts` | bigint orders that pass the harness's decision-time checks; band = min(350 bps, 30% of position), skipped by risk-cutting sells; wide slippage on entries |
| RegimeTrendStrategy | `src/strategy.ts` | composes the above once per batch; splits buys until 8 trades have filled (counted from fills) |

## Evidence (walk-forward, 72-bar cold windows; see RESEARCH.md)

The split is the two least-overlapping dev windows, each run through 10 regimes: raw, mirror,
reverse, drift ±, V, inverted V, narrow rally, narrow sell-off, crash.

| split | beat buy-and-hold | mean margin | worst margin | worst DD |
|---|---|---|---|---|
| tune A (bars 0..71) | 4/10 | +262.2 USDC | −182.5 (crash) | 19.21% |
| holdout B (bars 64..135, scored once) | 8/11 | +293.2 USDC | −10.8 | 12.67% |

The bot roughly ties buy-and-hold in chop and rallies. In sell-offs, V-shapes and narrow sell-offs it
gains +205 to +1,587 USDC per 10,000. Kit grader (docker) on the dev window: −862.09 vs buy-and-hold
−869.34, compliant (20 trades, DD 10.9%), reproduced on both runs.

## Run

```sh
node main.ts                               # agent-fun/bars-replay/v1 on stdin/stdout (Node 22.18+)
node tools/walkforward.ts --split holdout  # per-window report vs buy-and-hold
node tools/check-replay.ts                 # research replay pinned to the kit grader
node --test tests/*.test.ts
```

## License

MIT, see [LICENSE](LICENSE).
