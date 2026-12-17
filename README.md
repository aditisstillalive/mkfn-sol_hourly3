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
| allocate | `src/allocator.ts` | regime + guard → target weights, a mild 24h relative-value tilt, ceiling water-fill |
| DrawdownGuard | `src/risk.ts` | scales exposure down from 14% drawdown, flat at 21% (guardrail: 25%) |
| planOrders | `src/execution.ts` | bigint orders that pass the harness's decision-time checks, 8% rebalance band |
| RegimeTrendStrategy | `src/strategy.ts` | composes the above once per batch; split opening so ≥ 8 trades at the first fill |

## Evidence (walk-forward, 72-bar cold windows; see RESEARCH.md)

| split | beat buy-and-hold | mean margin | worst margin | worst DD |
|---|---|---|---|---|
| tune (16 windows) | 9/16 | +260.6 USDC | −0.00 | 12.96% |
| holdout (21 windows, scored once) | 10/21 | +279.0 USDC | −0.00 | 5.43% |

The bot ties buy-and-hold in chop and rallies. In sustained sell-offs it saves +1,260 to +1,571 USDC
per 10,000. Kit grader on the dev window: −860.46 vs buy-and-hold −869.34, compliant (16 trades,
DD 10.9%), reproduced on both runs.

## Run

```sh
node main.ts                               # agent-fun/bars-replay/v1 on stdin/stdout (Node 22.18+)
node tools/walkforward.ts --split holdout  # per-window report vs buy-and-hold
node tools/check-replay.ts                 # research replay pinned to the kit grader
node --test tests/*.test.ts
```

## License

MIT, see [LICENSE](LICENSE).
