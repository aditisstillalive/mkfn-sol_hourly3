// mkfn-sol_hourly3: a regime-gated hourly Solana bot for agent-fun/bars-replay/v1.
//
// The grader runs `node /bot/main.ts` with this repository at /bot and speaks the bars protocol on
// stdin/stdout. The strategy (src/strategy.ts) holds buy-and-hold's equal book while the hourly
// trend is up, and steps aside per asset and for the whole market when it breaks.

import { runBars } from './vendor/makefun-bars.ts';
import { DEFAULT_CONFIG } from './src/config.ts';
import { RegimeTrendStrategy } from './src/strategy.ts';

const strategy = new RegimeTrendStrategy(DEFAULT_CONFIG);

await runBars({
  onBatch(state) {
    return strategy.decide(state);
  },
});
