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
| TrendTracker | `src/signals.ts` | fast/slow EMA spread of log price, scored in its own random-walk standard deviations |
| RegimeBook | `src/regime.ts` | market gate on the equal-weight basket, plus a hysteresis trend gate per asset |
| DrawdownGuard | `src/risk.ts` | scales exposure down from 10% drawdown, flat at 16% (guardrail: 25%) |
| allocate | `src/allocator.ts` | regime + guard → target weights (never above buy-and-hold's book in a rally) |
| planOrders | `src/execution.ts` | bigint orders that pass the harness's decision-time checks, with a rebalance band |
| RegimeTrendStrategy | `src/strategy.ts` | composes the above once per batch |

## Run

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout (Node 22.18+)
```

## License

MIT, see [LICENSE](LICENSE).
